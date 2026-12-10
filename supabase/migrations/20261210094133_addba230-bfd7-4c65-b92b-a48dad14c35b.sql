CREATE TABLE public.catalog_creation_permissions (
 user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
 granted boolean NOT NULL DEFAULT false,
 granted_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.catalog_creation_permissions TO authenticated;
GRANT ALL ON public.catalog_creation_permissions TO service_role;
ALTER TABLE public.catalog_creation_permissions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Read own catalog permission or direction" ON public.catalog_creation_permissions FOR SELECT TO authenticated USING (user_id=(select auth.uid()) OR (select public.has_role(auth.uid(),'direction'::public.app_role)));
CREATE POLICY "Direction grants catalog creation" ON public.catalog_creation_permissions FOR INSERT TO authenticated WITH CHECK ((select public.has_role(auth.uid(),'direction'::public.app_role)));
CREATE POLICY "Direction changes catalog creation" ON public.catalog_creation_permissions FOR UPDATE TO authenticated USING ((select public.has_role(auth.uid(),'direction'::public.app_role))) WITH CHECK ((select public.has_role(auth.uid(),'direction'::public.app_role)));
CREATE POLICY "Direction revokes catalog creation" ON public.catalog_creation_permissions FOR DELETE TO authenticated USING ((select public.has_role(auth.uid(),'direction'::public.app_role)));
CREATE TRIGGER catalog_permission_updated_at BEFORE UPDATE ON public.catalog_creation_permissions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE OR REPLACE FUNCTION stock_private.can_create_catalog_article() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND (public.has_role(auth.uid(),'direction'::public.app_role) OR EXISTS(SELECT 1 FROM public.catalog_creation_permissions WHERE user_id=auth.uid() AND granted));
$$;
REVOKE ALL ON FUNCTION stock_private.can_create_catalog_article() FROM PUBLIC,anon;
GRANT USAGE ON SCHEMA stock_private TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION stock_private.can_create_catalog_article() TO authenticated,service_role;
CREATE OR REPLACE FUNCTION public.can_create_catalog_article() RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT stock_private.can_create_catalog_article(); $$;
REVOKE ALL ON FUNCTION public.can_create_catalog_article() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.can_create_catalog_article() TO authenticated,service_role;
ALTER TABLE public.stock_products ADD COLUMN supplier_reference text;
DROP POLICY "Managers can insert stock products" ON public.stock_products;
CREATE POLICY "Authorized users create catalog articles" ON public.stock_products FOR INSERT TO authenticated WITH CHECK ((select public.can_create_catalog_article()));
CREATE POLICY "Catalog creation permission required" ON public.stock_products AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((select public.can_create_catalog_article()));
CREATE OR REPLACE FUNCTION stock_private.initialize_catalog_article() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.role()='authenticated' AND NOT stock_private.can_create_catalog_article() THEN RAISE EXCEPTION 'Vous ne pouvez pas créer de référence catalogue.' USING ERRCODE='42501'; END IF;
 IF NEW.reference IS NULL OR NEW.reference='' THEN NEW.reference:=public.generate_stock_reference(); END IF;
 IF NEW.barcode IS NULL OR NEW.barcode='' THEN NEW.barcode:=public.generate_unique_barcode(); END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER initialize_catalog_article BEFORE INSERT ON public.stock_products FOR EACH ROW EXECUTE FUNCTION stock_private.initialize_catalog_article();
CREATE OR REPLACE FUNCTION public.ensure_stock_item_product() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE product public.stock_products;
BEGIN
 IF NEW.product_id IS NULL THEN
  IF auth.role()='authenticated' AND NOT stock_private.can_create_catalog_article() THEN RAISE EXCEPTION 'Choisissez une référence existante du catalogue.' USING ERRCODE='42501'; END IF;
  INSERT INTO public.stock_products(name,reference,category,unit,brand,photo_url,barcode,supplier_reference) VALUES(NEW.name,NEW.reference,NEW.category,NEW.unit,NEW.brand,NEW.photo_url,NEW.barcode,NEW.supplier_reference) RETURNING * INTO product;
  NEW.product_id:=product.id;
 ELSE SELECT * INTO product FROM public.stock_products WHERE id=NEW.product_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Référence catalogue introuvable.'; END IF;
 END IF;
 NEW.name:=product.name; NEW.reference:=product.reference; NEW.category:=product.category; NEW.unit:=product.unit; NEW.brand:=product.brand; NEW.photo_url:=product.photo_url;
 NEW.supplier_reference:=coalesce(NEW.supplier_reference,product.supplier_reference);
 RETURN NEW;
END; $$;
-- Local stock writes never propagate metadata back to the catalog.
CREATE OR REPLACE FUNCTION public.sync_stock_product_from_item() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$ BEGIN RETURN NEW; END; $$;
CREATE OR REPLACE FUNCTION stock_private.keep_catalog_metadata() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE product public.stock_products;
BEGIN
 SELECT * INTO product FROM public.stock_products WHERE id=NEW.product_id;
 IF FOUND THEN NEW.name:=product.name; NEW.reference:=product.reference; NEW.category:=product.category; NEW.unit:=product.unit; NEW.brand:=product.brand; NEW.photo_url:=product.photo_url; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER z_keep_catalog_metadata BEFORE UPDATE ON public.stock_items FOR EACH ROW EXECUTE FUNCTION stock_private.keep_catalog_metadata();
CREATE POLICY "Stock writes stay on authorized base" ON public.stock_items AS RESTRICTIVE FOR ALL TO authenticated USING ((select public.has_role(auth.uid(),'direction'::public.app_role)) OR (select public.has_role(auth.uid(),'administratif'::public.app_role)) OR base_id=(select public.get_user_base_id())) WITH CHECK ((select public.has_role(auth.uid(),'direction'::public.app_role)) OR (select public.has_role(auth.uid(),'administratif'::public.app_role)) OR base_id=(select public.get_user_base_id()));
CREATE POLICY "Movement writes stay on authorized base" ON public.stock_movements AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((select public.has_role(auth.uid(),'direction'::public.app_role)) OR (select public.has_role(auth.uid(),'administratif'::public.app_role)) OR base_id=(select public.get_user_base_id()));
CREATE UNIQUE INDEX stock_catalog_scan_once ON public.stock_movements(scan_event_id) WHERE movement_type IN ('catalog_in','catalog_out');
CREATE OR REPLACE FUNCTION stock_private.adjust_catalog_stock(p_product_id uuid,p_base_id uuid,p_delta integer,p_location text,p_scan_event_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE product public.stock_products; item public.stock_items; previous public.stock_movements; v_type text := CASE WHEN p_delta>0 THEN 'catalog_in' ELSE 'catalog_out' END;
BEGIN
 IF auth.uid() IS NULL OR NOT (public.has_role(auth.uid(),'direction'::public.app_role) OR public.has_role(auth.uid(),'chef_base'::public.app_role) OR public.has_role(auth.uid(),'technicien'::public.app_role) OR public.has_role(auth.uid(),'administratif'::public.app_role)) THEN RAISE EXCEPTION 'Accès au stock refusé.' USING ERRCODE='42501'; END IF;
 IF p_base_id IS NULL OR (NOT public.has_role(auth.uid(),'direction'::public.app_role) AND NOT public.has_role(auth.uid(),'administratif'::public.app_role) AND p_base_id IS DISTINCT FROM public.get_user_base_id()) THEN RAISE EXCEPTION 'Vous pouvez modifier uniquement le stock de votre base.' USING ERRCODE='42501'; END IF;
 IF p_delta IS NULL OR p_delta=0 OR p_scan_event_id IS NULL THEN RAISE EXCEPTION 'Quantité ou identifiant de mouvement invalide.'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_scan_event_id::text,0));
 SELECT * INTO product FROM public.stock_products WHERE id=p_product_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Référence catalogue introuvable.'; END IF;
 SELECT * INTO previous FROM public.stock_movements WHERE scan_event_id=p_scan_event_id AND movement_type IN ('catalog_in','catalog_out');
 IF FOUND THEN
  IF previous.actor IS DISTINCT FROM auth.uid() OR previous.base_id IS DISTINCT FROM p_base_id OR previous.sku IS DISTINCT FROM p_product_id::text OR previous.qty IS DISTINCT FROM abs(p_delta) OR previous.movement_type IS DISTINCT FROM v_type THEN RAISE EXCEPTION 'Identifiant de mouvement déjà utilisé.'; END IF;
  SELECT * INTO item FROM public.stock_items WHERE product_id=p_product_id AND base_id=p_base_id;
  RETURN to_jsonb(item);
 END IF;
 SELECT * INTO item FROM public.stock_items WHERE product_id=p_product_id AND base_id=p_base_id FOR UPDATE;
 IF NOT FOUND THEN
  IF p_delta<0 THEN RAISE EXCEPTION 'Quantité insuffisante en stock.'; END IF;
  INSERT INTO public.stock_items(product_id,name,base_id,quantity,location) VALUES(p_product_id,product.name,p_base_id,0,nullif(p_location,'')) RETURNING * INTO item;
 END IF;
 IF coalesce(item.quantity,0)+p_delta<0 THEN RAISE EXCEPTION 'Quantité insuffisante en stock.'; END IF;
 UPDATE public.stock_items SET quantity=coalesce(quantity,0)+p_delta, location=CASE WHEN p_location IS NULL OR p_location='' THEN location ELSE p_location END WHERE id=item.id RETURNING * INTO item;
 INSERT INTO public.stock_movements(movement_type,base_id,sku,qty,scan_event_id,actor,notes) VALUES(v_type,p_base_id,p_product_id::text,abs(p_delta),p_scan_event_id,auth.uid(),product.name);
 RETURN to_jsonb(item);
END; $$;
REVOKE ALL ON FUNCTION stock_private.adjust_catalog_stock(uuid,uuid,integer,text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION stock_private.adjust_catalog_stock(uuid,uuid,integer,text,uuid) TO authenticated,service_role;
CREATE OR REPLACE FUNCTION public.adjust_catalog_stock(p_product_id uuid,p_base_id uuid,p_delta integer,p_location text DEFAULT '',p_scan_event_id uuid DEFAULT gen_random_uuid()) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT stock_private.adjust_catalog_stock(p_product_id,p_base_id,p_delta,p_location,p_scan_event_id); $$;
REVOKE ALL ON FUNCTION public.adjust_catalog_stock(uuid,uuid,integer,text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.adjust_catalog_stock(uuid,uuid,integer,text,uuid) TO authenticated,service_role;
REVOKE ALL ON FUNCTION stock_private.initialize_catalog_article(),stock_private.keep_catalog_metadata() FROM PUBLIC,anon,authenticated;