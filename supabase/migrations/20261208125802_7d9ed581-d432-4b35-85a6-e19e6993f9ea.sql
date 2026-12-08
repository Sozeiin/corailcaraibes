CREATE SCHEMA IF NOT EXISTS stock_private;
REVOKE ALL ON SCHEMA stock_private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA stock_private TO authenticated, service_role;

CREATE OR REPLACE FUNCTION stock_private.guard_item_management()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE fk record; linked boolean;
BEGIN
  IF TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND (
    NEW.name IS DISTINCT FROM OLD.name OR NEW.reference IS DISTINCT FROM OLD.reference OR
    NEW.category IS DISTINCT FROM OLD.category OR NEW.unit IS DISTINCT FROM OLD.unit OR
    NEW.brand IS DISTINCT FROM OLD.brand OR NEW.photo_url IS DISTINCT FROM OLD.photo_url OR
    NEW.barcode IS DISTINCT FROM OLD.barcode OR NEW.product_id IS DISTINCT FROM OLD.product_id OR
    NEW.base_id IS DISTINCT FROM OLD.base_id
  )) THEN
    IF auth.role() = 'authenticated' AND NOT public.has_role(auth.uid(), 'direction'::public.app_role) THEN
      RAISE EXCEPTION 'Seule la Direction peut modifier ou supprimer une fiche article.' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    FOR fk IN SELECT ns.nspname, c.relname, a.attname
      FROM pg_catalog.pg_constraint k
      JOIN pg_catalog.pg_class c ON c.oid = k.conrelid
      JOIN pg_catalog.pg_namespace ns ON ns.oid = c.relnamespace
      JOIN pg_catalog.pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
      WHERE k.contype = 'f' AND k.confrelid = 'public.stock_items'::regclass
      AND pg_catalog.cardinality(k.conkey) = 1
    LOOP
      EXECUTE pg_catalog.format('SELECT EXISTS (SELECT 1 FROM %I.%I WHERE %I = $1)', fk.nspname, fk.relname, fk.attname) INTO linked USING OLD.id;
      IF linked THEN
        RAISE EXCEPTION 'Cet article est utilisé dans un historique ou une opération ; sa suppression est impossible.' USING ERRCODE = '23503';
      END IF;
    END LOOP;
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION stock_private.guard_item_management() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_stock_item_management BEFORE UPDATE OR DELETE ON public.stock_items
FOR EACH ROW EXECUTE FUNCTION stock_private.guard_item_management();

CREATE POLICY "Direction only edits product master" ON public.stock_products AS RESTRICTIVE
FOR UPDATE TO authenticated USING (public.has_role(auth.uid(), 'direction'::public.app_role))
WITH CHECK (public.has_role(auth.uid(), 'direction'::public.app_role));
CREATE POLICY "Direction only deletes product master" ON public.stock_products AS RESTRICTIVE
FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'direction'::public.app_role));
CREATE POLICY "Direction only deletes stock locations" ON public.stock_items AS RESTRICTIVE
FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'direction'::public.app_role));

CREATE OR REPLACE FUNCTION stock_private.sync_product_locations()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.role() = 'authenticated' AND NOT public.has_role(auth.uid(), 'direction'::public.app_role) THEN
    RAISE EXCEPTION 'Seule la Direction peut modifier une fiche article.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.stock_items SET name = NEW.name, reference = NEW.reference, category = NEW.category,
    unit = NEW.unit, brand = NEW.brand, photo_url = NEW.photo_url
  WHERE product_id = NEW.id AND (name, reference, category, unit, brand, photo_url)
    IS DISTINCT FROM (NEW.name, NEW.reference, NEW.category, NEW.unit, NEW.brand, NEW.photo_url);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION stock_private.sync_product_locations() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER sync_product_locations AFTER UPDATE ON public.stock_products
FOR EACH ROW WHEN ((OLD.name, OLD.reference, OLD.category, OLD.unit, OLD.brand, OLD.photo_url)
IS DISTINCT FROM (NEW.name, NEW.reference, NEW.category, NEW.unit, NEW.brand, NEW.photo_url))
EXECUTE FUNCTION stock_private.sync_product_locations();

-- Keep per-location barcodes unique; a metadata update must not replace the master barcode.
CREATE OR REPLACE FUNCTION public.sync_stock_product_from_item()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF NEW.product_id IS NOT NULL AND (NEW.name, NEW.reference, NEW.category, NEW.unit, NEW.brand, NEW.photo_url, NEW.barcode)
    IS DISTINCT FROM (OLD.name, OLD.reference, OLD.category, OLD.unit, OLD.brand, OLD.photo_url, OLD.barcode) THEN
    UPDATE public.stock_products SET name = NEW.name, reference = NEW.reference, category = NEW.category,
      unit = NEW.unit, brand = NEW.brand, photo_url = NEW.photo_url,
      barcode = CASE WHEN NEW.barcode IS DISTINCT FROM OLD.barcode THEN NEW.barcode ELSE barcode END
    WHERE id = NEW.product_id;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.sync_stock_product_from_item() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_stock_product_from_item() TO authenticated, service_role;