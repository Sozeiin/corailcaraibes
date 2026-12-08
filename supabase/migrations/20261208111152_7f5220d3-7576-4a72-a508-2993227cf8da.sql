CREATE SCHEMA IF NOT EXISTS maintenance_private;
REVOKE ALL ON SCHEMA maintenance_private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA maintenance_private TO authenticated, service_role;
ALTER TABLE public.intervention_parts ADD COLUMN approval_status text NOT NULL DEFAULT 'approved', ADD COLUMN approval_managed boolean NOT NULL DEFAULT false, ADD COLUMN requested_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL, ADD COLUMN requested_by_name text, ADD COLUMN approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL, ADD COLUMN approved_by_name text, ADD COLUMN approved_at timestamptz, ADD COLUMN rejection_reason text, ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.stock_reservations ADD COLUMN intervention_part_id uuid REFERENCES public.intervention_parts(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX stock_reservations_intervention_part_idx ON public.stock_reservations(intervention_part_id) WHERE intervention_part_id IS NOT NULL;
CREATE INDEX intervention_parts_pending_idx ON public.intervention_parts(intervention_id, used_at) WHERE approval_status='pending';
CREATE POLICY "Managed part reservations cannot be changed directly" ON public.stock_reservations AS RESTRICTIVE FOR ALL TO authenticated USING (intervention_part_id IS NULL) WITH CHECK (intervention_part_id IS NULL);
-- A SELECT-specific permissive policy preserves visibility of managed reservations;
-- the restrictive mutation policies below protect them while allowing reads.
DROP POLICY "Managed part reservations cannot be changed directly" ON public.stock_reservations;
CREATE POLICY "Managed reservations protected insert" ON public.stock_reservations AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (intervention_part_id IS NULL);
CREATE POLICY "Managed reservations protected update" ON public.stock_reservations AS RESTRICTIVE FOR UPDATE TO authenticated USING (intervention_part_id IS NULL) WITH CHECK (intervention_part_id IS NULL);
CREATE POLICY "Managed reservations protected delete" ON public.stock_reservations AS RESTRICTIVE FOR DELETE TO authenticated USING (intervention_part_id IS NULL);
CREATE OR REPLACE FUNCTION maintenance_private.can_review_parts(p_base_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND (EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id=auth.uid() AND r.role IN ('direction','super_admin')) OR (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.base_id=p_base_id) AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id=auth.uid() AND r.role IN ('chef_base','administratif'))));
$$;
REVOKE ALL ON FUNCTION maintenance_private.can_review_parts(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION maintenance_private.can_review_parts(uuid) TO authenticated,service_role;
CREATE OR REPLACE FUNCTION public.intervention_parts_require_approval(p_base_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT p_base_id='550e8400-e29b-41d4-a716-446655440002'::uuid AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.base_id=p_base_id) AND EXISTS(SELECT 1 FROM public.user_roles r WHERE r.user_id=auth.uid() AND r.role='technicien') AND NOT maintenance_private.can_review_parts(p_base_id);
$$;
REVOKE ALL ON FUNCTION public.intervention_parts_require_approval(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.intervention_parts_require_approval(uuid) TO authenticated,service_role;
CREATE OR REPLACE FUNCTION maintenance_private.guard_part() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_base uuid; v_stock_base uuid; v_reviewer boolean; v_name text;
BEGIN
 SELECT base_id INTO v_base FROM public.interventions WHERE id=COALESCE(NEW.intervention_id,OLD.intervention_id);
 IF TG_OP='DELETE' THEN
   IF OLD.approval_managed AND (OLD.approval_status<>'pending' OR NOT (maintenance_private.can_review_parts(v_base) OR OLD.requested_by=auth.uid())) THEN RAISE EXCEPTION 'Cette pièce validée ou refusée ne peut pas être supprimée'; END IF;
   RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' AND (NEW.intervention_id IS DISTINCT FROM OLD.intervention_id OR NEW.approval_managed IS DISTINCT FROM OLD.approval_managed OR NEW.requested_by IS DISTINCT FROM OLD.requested_by OR NEW.requested_by_name IS DISTINCT FROM OLD.requested_by_name) THEN RAISE EXCEPTION 'Identité de la demande immuable'; END IF;
 v_reviewer:=maintenance_private.can_review_parts(v_base);
 IF TG_OP='INSERT' THEN
   NEW.approval_managed:=v_base='550e8400-e29b-41d4-a716-446655440002'::uuid;
   NEW.requested_by:=auth.uid(); SELECT name INTO NEW.requested_by_name FROM public.profiles WHERE id=auth.uid();
   NEW.approval_status:=CASE WHEN public.intervention_parts_require_approval(v_base) THEN 'pending' ELSE 'approved' END;
   NEW.approved_by:=NULL; NEW.approved_by_name:=NULL; NEW.approved_at:=NULL; NEW.rejection_reason:=NULL;
   IF NEW.approval_managed AND NOT v_reviewer AND NOT public.intervention_parts_require_approval(v_base) THEN RAISE EXCEPTION 'Accès non autorisé'; END IF;
 END IF;
 IF NEW.approval_managed THEN
   IF NEW.quantity IS NULL OR NEW.quantity<1 THEN RAISE EXCEPTION 'La quantité doit être un entier positif'; END IF;
   IF NEW.stock_item_id IS NOT NULL THEN
     SELECT base_id INTO v_stock_base FROM public.stock_items WHERE id=NEW.stock_item_id;
     IF v_stock_base IS DISTINCT FROM v_base THEN RAISE EXCEPTION 'La pièce doit appartenir au stock de la base de l intervention'; END IF;
   END IF;
   IF TG_OP='UPDATE' THEN
     IF OLD.approval_status<>'pending' THEN
       IF NEW.part_name IS DISTINCT FROM OLD.part_name OR NEW.quantity IS DISTINCT FROM OLD.quantity OR NEW.stock_item_id IS DISTINCT FROM OLD.stock_item_id OR NEW.unit_cost IS DISTINCT FROM OLD.unit_cost OR NEW.notes IS DISTINCT FROM OLD.notes OR NEW.component_id IS DISTINCT FROM OLD.component_id OR NEW.approval_status IS DISTINCT FROM OLD.approval_status OR NEW.approved_by IS DISTINCT FROM OLD.approved_by OR NEW.approved_at IS DISTINCT FROM OLD.approved_at OR NEW.approved_by_name IS DISTINCT FROM OLD.approved_by_name OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason THEN RAISE EXCEPTION 'Une pièce validée ou refusée est immuable'; END IF;
       RETURN NEW;
     END IF;
     IF NOT v_reviewer AND OLD.requested_by IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'Vous ne pouvez modifier que vos pièces en attente'; END IF;
     IF NOT v_reviewer AND (NEW.approval_status IS DISTINCT FROM OLD.approval_status OR NEW.approved_by IS DISTINCT FROM OLD.approved_by OR NEW.approved_by_name IS DISTINCT FROM OLD.approved_by_name OR NEW.approved_at IS DISTINCT FROM OLD.approved_at OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason) THEN RAISE EXCEPTION 'Validation réservée au chef de base'; END IF;
   END IF;
   IF NEW.approval_status NOT IN ('pending','approved','rejected') THEN RAISE EXCEPTION 'Statut invalide'; END IF;
   IF NEW.approval_status='rejected' AND NULLIF(btrim(NEW.rejection_reason),'') IS NULL THEN RAISE EXCEPTION 'Le motif du refus est obligatoire'; END IF;
   IF NEW.approval_status='approved' THEN
     IF NOT v_reviewer THEN RAISE EXCEPTION 'Validation réservée au chef de base'; END IF;
     NEW.approved_by:=auth.uid(); SELECT name INTO NEW.approved_by_name FROM public.profiles WHERE id=auth.uid(); NEW.approved_at:=now(); NEW.rejection_reason:=NULL;
   ELSIF NEW.approval_status='rejected' THEN
     NEW.approved_by:=auth.uid(); SELECT name INTO NEW.approved_by_name FROM public.profiles WHERE id=auth.uid(); NEW.approved_at:=now();
   ELSE NEW.approved_by:=NULL; NEW.approved_by_name:=NULL; NEW.approved_at:=NULL; NEW.rejection_reason:=NULL;
   END IF;
 END IF;
 NEW.updated_at:=now(); RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION maintenance_private.guard_part() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER guard_intervention_part BEFORE INSERT OR UPDATE OR DELETE ON public.intervention_parts FOR EACH ROW EXECUTE FUNCTION maintenance_private.guard_part();
CREATE OR REPLACE FUNCTION maintenance_private.apply_part() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_base uuid; v_title text; v_sku text;
BEGIN
 IF NOT NEW.approval_managed THEN RETURN NEW; END IF;
 SELECT base_id,title INTO v_base,v_title FROM public.interventions WHERE id=NEW.intervention_id;
 IF NEW.approval_status='pending' AND NEW.stock_item_id IS NOT NULL THEN
   INSERT INTO public.stock_reservations(stock_item_id,intervention_id,intervention_part_id,quantity,reserved_by,notes) VALUES(NEW.stock_item_id,NEW.intervention_id,NEW.id,NEW.quantity,NEW.requested_by,'Pièce en attente de validation') ON CONFLICT(intervention_part_id) WHERE intervention_part_id IS NOT NULL DO UPDATE SET quantity=EXCLUDED.quantity,stock_item_id=EXCLUDED.stock_item_id,updated_at=now();
 ELSE DELETE FROM public.stock_reservations WHERE intervention_part_id=NEW.id; END IF;
 IF NEW.approval_status='approved' AND (TG_OP='INSERT' OR OLD.approval_status='pending') AND NEW.stock_item_id IS NOT NULL THEN
   SELECT COALESCE(NULLIF(reference,''),name) INTO v_sku FROM public.stock_items WHERE id=NEW.stock_item_id FOR UPDATE;
   UPDATE public.stock_items SET quantity=quantity-NEW.quantity,last_updated=now() WHERE id=NEW.stock_item_id;
   INSERT INTO public.stock_movements(movement_type,base_id,sku,qty,actor,notes) VALUES('outbound_intervention',v_base,v_sku,-NEW.quantity,auth.uid(),'Validation pièces intervention '||v_title||' ; pièce '||NEW.id||' ; validateur '||COALESCE(NEW.approved_by_name,''));
 END IF;
 IF TG_OP='INSERT' AND NEW.approval_status='pending' THEN
   INSERT INTO public.notifications(user_id,type,title,message,data) SELECT DISTINCT p.id,'intervention_parts_pending','Pièces à valider',COALESCE(NEW.requested_by_name,'Technicien')||' : '||NEW.quantity||' × '||NEW.part_name||' — '||v_title,jsonb_build_object('intervention_id',NEW.intervention_id,'part_id',NEW.id,'url','/maintenance') FROM public.profiles p JOIN public.user_roles r ON r.user_id=p.id WHERE p.base_id=v_base AND r.role='chef_base';
 ELSIF TG_OP='UPDATE' AND OLD.approval_status='pending' AND NEW.approval_status='rejected' AND NEW.requested_by IS NOT NULL THEN
   INSERT INTO public.notifications(user_id,type,title,message,data) VALUES(NEW.requested_by,'intervention_part_rejected','Sortie de pièce refusée',NEW.part_name||' : '||NEW.rejection_reason,jsonb_build_object('intervention_id',NEW.intervention_id,'part_id',NEW.id,'url','/maintenance'));
 END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION maintenance_private.apply_part() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER apply_intervention_part AFTER INSERT OR UPDATE ON public.intervention_parts FOR EACH ROW EXECUTE FUNCTION maintenance_private.apply_part();
CREATE OR REPLACE FUNCTION public.approve_intervention_part(p_part_id uuid,p_quantity integer) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.intervention_parts%ROWTYPE; b uuid;
BEGIN
 SELECT * INTO p FROM public.intervention_parts WHERE id=p_part_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Pièce introuvable'; END IF;
 SELECT base_id INTO b FROM public.interventions WHERE id=p.intervention_id;
 IF NOT maintenance_private.can_review_parts(b) THEN RAISE EXCEPTION 'Accès non autorisé'; END IF;
 IF NOT p.approval_managed OR p.approval_status<>'pending' THEN RAISE EXCEPTION 'Cette pièce a déjà été traitée'; END IF;
 UPDATE public.intervention_parts SET quantity=p_quantity,approval_status='approved' WHERE id=p_part_id;
END;
$$;
CREATE OR REPLACE FUNCTION public.reject_intervention_part(p_part_id uuid,p_reason text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.intervention_parts%ROWTYPE; b uuid;
BEGIN
 SELECT * INTO p FROM public.intervention_parts WHERE id=p_part_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Pièce introuvable'; END IF;
 SELECT base_id INTO b FROM public.interventions WHERE id=p.intervention_id;
 IF NOT maintenance_private.can_review_parts(b) THEN RAISE EXCEPTION 'Accès non autorisé'; END IF;
 IF NOT p.approval_managed OR p.approval_status<>'pending' THEN RAISE EXCEPTION 'Cette pièce a déjà été traitée'; END IF;
 UPDATE public.intervention_parts SET approval_status='rejected',rejection_reason=p_reason WHERE id=p_part_id;
END;
$$;
REVOKE ALL ON FUNCTION public.approve_intervention_part(uuid,integer),public.reject_intervention_part(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.approve_intervention_part(uuid,integer),public.reject_intervention_part(uuid,text) TO authenticated,service_role;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.intervention_parts TO authenticated;
GRANT ALL ON public.intervention_parts TO service_role;