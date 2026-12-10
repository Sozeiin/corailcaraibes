CREATE OR REPLACE FUNCTION public.ensure_stock_item_product() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE product public.stock_products; created boolean := false;
BEGIN
 IF NEW.product_id IS NULL THEN
  IF auth.role()='authenticated' AND NOT stock_private.can_create_catalog_article() THEN RAISE EXCEPTION 'Choisissez une référence existante du catalogue.' USING ERRCODE='42501'; END IF;
  INSERT INTO public.stock_products(name,reference,category,unit,brand,photo_url,barcode,supplier_reference) VALUES(NEW.name,NEW.reference,NEW.category,NEW.unit,NEW.brand,NEW.photo_url,nullif(NEW.barcode,''),NEW.supplier_reference) RETURNING * INTO product;
  NEW.product_id:=product.id; created:=true;
 ELSE SELECT * INTO product FROM public.stock_products WHERE id=NEW.product_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Référence catalogue introuvable.'; END IF;
 END IF;
 NEW.name:=product.name; NEW.reference:=product.reference; NEW.category:=product.category; NEW.unit:=product.unit; NEW.brand:=product.brand; NEW.photo_url:=product.photo_url;
 NEW.supplier_reference:=coalesce(NEW.supplier_reference,product.supplier_reference);
 IF created THEN NEW.barcode:=product.barcode; END IF;
 RETURN NEW;
END; $$;