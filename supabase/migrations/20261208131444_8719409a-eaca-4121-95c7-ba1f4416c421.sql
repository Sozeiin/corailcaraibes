CREATE OR REPLACE FUNCTION stock_private.guard_product_management()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.role() = 'authenticated' AND NOT public.has_role(auth.uid(), 'direction'::public.app_role) THEN
    RAISE EXCEPTION 'Seule la Direction peut modifier ou supprimer une fiche article.' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION stock_private.guard_product_management() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_stock_product_management BEFORE UPDATE OR DELETE ON public.stock_products
FOR EACH ROW EXECUTE FUNCTION stock_private.guard_product_management();

DO $$
DECLARE
  director uuid;
  actors jsonb;
  actor jsonb;
  product uuid := gen_random_uuid();
  item uuid;
  second_item uuid;
  base_one uuid;
  base_two uuid;
  changed integer;
  original_barcode text;
  fixture_name text := '__stock_test_' || gen_random_uuid()::text;
BEGIN
  SELECT user_id INTO STRICT director FROM public.user_roles WHERE role = 'direction' LIMIT 1;
  SELECT jsonb_agg(to_jsonb(a)) INTO actors FROM (
    SELECT DISTINCT ON (r.role) r.role::text AS role, r.user_id, p.base_id
    FROM public.user_roles r JOIN public.profiles p ON p.id = r.user_id
    WHERE r.role IN ('administratif', 'chef_base', 'technicien') AND p.base_id IS NOT NULL
    ORDER BY r.role, r.user_id
  ) a;
  IF jsonb_array_length(actors) <> 3 THEN RAISE EXCEPTION 'Missing role fixtures'; END IF;
  SELECT id INTO STRICT base_one FROM public.bases ORDER BY id LIMIT 1;
  SELECT id INTO STRICT base_two FROM public.bases WHERE id <> base_one ORDER BY id LIMIT 1;
  BEGIN
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', director, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    INSERT INTO public.stock_products (id, name, unit) VALUES (product, fixture_name, 'pièce');
    INSERT INTO public.stock_items (product_id, name, unit, base_id, quantity) VALUES (product, fixture_name, 'pièce', base_one, 12) RETURNING id INTO item;
    INSERT INTO public.stock_items (product_id, name, unit, base_id, quantity) VALUES (product, fixture_name, 'pièce', base_two, 0) RETURNING id INTO second_item;
    IF (SELECT count(*) FROM public.stock_products WHERE id = product) <> 1 THEN RAISE EXCEPTION 'Location addition duplicated master'; END IF;
    IF (SELECT count(*) FROM public.stock_items WHERE product_id = product) <> 2 THEN RAISE EXCEPTION 'Missing second location'; END IF;
    SELECT barcode INTO original_barcode FROM public.stock_products WHERE id = product;
    UPDATE public.stock_items SET name = fixture_name || '_edited' WHERE id = item;
    IF (SELECT count(*) FROM public.stock_items WHERE product_id = product AND name = fixture_name || '_edited') <> 2 THEN RAISE EXCEPTION 'Master edit did not synchronize locations'; END IF;
    IF (SELECT quantity FROM public.stock_items WHERE id = second_item) <> 0 THEN RAISE EXCEPTION 'Master edit changed quantity'; END IF;
    IF (SELECT barcode FROM public.stock_products WHERE id = product) IS DISTINCT FROM original_barcode THEN RAISE EXCEPTION 'Master barcode overwritten by sibling'; END IF;
    FOR actor IN SELECT value FROM jsonb_array_elements(actors) LOOP
      SELECT id INTO item FROM public.stock_items WHERE product_id = product AND base_id = (actor->>'base_id')::uuid;
      IF item IS NULL THEN
        INSERT INTO public.stock_items (product_id, name, unit, base_id, quantity) VALUES (product, fixture_name || '_edited', 'pièce', (actor->>'base_id')::uuid, 0) RETURNING id INTO item;
      END IF;
      PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', actor->>'user_id', 'role', 'authenticated')::text, true);
      UPDATE public.stock_products SET name = fixture_name || '_forbidden' WHERE id = product;
      GET DIAGNOSTICS changed = ROW_COUNT;
      IF changed <> 0 THEN RAISE EXCEPTION 'Non-Direction master update allowed: %', actor->>'role'; END IF;
      DELETE FROM public.stock_products WHERE id = product;
      GET DIAGNOSTICS changed = ROW_COUNT;
      IF changed <> 0 THEN RAISE EXCEPTION 'Non-Direction master deletion allowed'; END IF;
      BEGIN
        UPDATE public.stock_items SET name = fixture_name || '_forbidden' WHERE id = item;
        GET DIAGNOSTICS changed = ROW_COUNT;
        IF changed > 0 THEN RAISE EXCEPTION 'Non-Direction location edit allowed'; END IF;
      EXCEPTION WHEN insufficient_privilege THEN NULL;
      END;
      DELETE FROM public.stock_items WHERE id = item;
      GET DIAGNOSTICS changed = ROW_COUNT;
      IF changed <> 0 THEN RAISE EXCEPTION 'Non-Direction location deletion allowed'; END IF;
      UPDATE public.stock_items SET quantity = quantity + 1 WHERE id = item;
      GET DIAGNOSTICS changed = ROW_COUNT;
      IF changed <> 1 THEN RAISE EXCEPTION 'Existing stock operation blocked for %', actor->>'role'; END IF;
      PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', director, 'role', 'authenticated')::text, true);
    END LOOP;
    DELETE FROM public.stock_products WHERE id = product;
    GET DIAGNOSTICS changed = ROW_COUNT;
    IF changed <> 1 OR EXISTS (SELECT 1 FROM public.stock_items WHERE product_id = product) THEN RAISE EXCEPTION 'Direction deletion failed'; END IF;
    RAISE EXCEPTION 'Rollback successful fixtures' USING ERRCODE = 'PZ001';
  EXCEPTION WHEN SQLSTATE 'PZ001' THEN
    RAISE NOTICE 'PASS: same master across bases, synchronized metadata, stable quantities/barcode, Direction-only edits/deletes, stock operations preserved';
  END;
END;
$$;