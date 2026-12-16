-- Transactional regression test: it always ends with an exception, so every fixture rolls back.
DO $$
DECLARE director uuid; super_admin uuid; chef uuid; chef_base uuid; tech uuid; tech_base uuid; other_base uuid;
  product uuid; scan uuid := gen_random_uuid(); item jsonb; qty int; photo text; failed boolean;
  fixture text := '__catalog_test_' || gen_random_uuid()::text;
BEGIN
  SELECT user_id INTO STRICT director FROM public.user_roles WHERE role='direction' LIMIT 1;
  SELECT user_id INTO STRICT super_admin FROM public.user_roles WHERE role='super_admin' LIMIT 1;
  SELECT p.id,p.base_id INTO STRICT chef,chef_base FROM public.profiles p WHERE p.role='chef_base' AND p.base_id IS NOT NULL AND public.has_role(p.id,'chef_base') LIMIT 1;
  SELECT p.id,p.base_id INTO STRICT tech,tech_base FROM public.profiles p WHERE p.role='technicien' AND p.base_id IS NOT NULL AND public.has_role(p.id,'technicien') LIMIT 1;
  SELECT id INTO STRICT other_base FROM public.bases WHERE id<>chef_base LIMIT 1;
  DELETE FROM public.catalog_creation_permissions WHERE user_id IN (chef,tech);
  EXECUTE 'SET LOCAL ROLE authenticated';
  -- 1. Without the permission a chef de base cannot create a catalog article.
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub',chef,'role','authenticated')::text, true);
  failed := false;
  BEGIN INSERT INTO public.stock_products(name,unit) VALUES(fixture||'x','pièce'); EXCEPTION WHEN insufficient_privilege THEN failed := true; END;
  IF NOT failed THEN RAISE EXCEPTION 'FAIL: creation without permission'; END IF;
  -- 2. A chef de base cannot grant himself the permission.
  failed := false;
  BEGIN INSERT INTO public.catalog_creation_permissions(user_id,granted) VALUES(chef,true); EXCEPTION WHEN insufficient_privilege THEN failed := true; END;
  IF NOT failed THEN RAISE EXCEPTION 'FAIL: self grant'; END IF;
  -- 3. Direction grants it; then the chef can create.
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub',director,'role','authenticated')::text, true);
  INSERT INTO public.catalog_creation_permissions(user_id,granted,granted_by) VALUES(chef,true,director);
  -- The super administrator displayed as Direction can grant the permission and create articles too.
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub',super_admin,'role','authenticated')::text, true);
  INSERT INTO public.catalog_creation_permissions(user_id,granted,granted_by) VALUES(tech,true,super_admin)
  ON CONFLICT (user_id) DO UPDATE SET granted=EXCLUDED.granted,granted_by=EXCLUDED.granted_by;
  INSERT INTO public.catalog_creation_permissions(user_id,granted,granted_by) VALUES(tech,false,super_admin)
  ON CONFLICT (user_id) DO UPDATE SET granted=EXCLUDED.granted,granted_by=EXCLUDED.granted_by;
  INSERT INTO public.catalog_creation_permissions(user_id,granted,granted_by) VALUES(tech,true,super_admin)
  ON CONFLICT (user_id) DO UPDATE SET granted=EXCLUDED.granted,granted_by=EXCLUDED.granted_by;
  IF NOT EXISTS(SELECT 1 FROM public.catalog_creation_permissions WHERE user_id=tech AND granted) THEN RAISE EXCEPTION 'FAIL: super admin permission read'; END IF;
  IF NOT public.can_create_catalog_article() THEN RAISE EXCEPTION 'FAIL: super admin catalog rights'; END IF;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub',chef,'role','authenticated')::text, true);
  INSERT INTO public.stock_products(name,unit,photo_url) VALUES(fixture,'pièce','photo-test.jpg') RETURNING id INTO product;
  -- 4. Article is visible to a technician without local stock.
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub',tech,'role','authenticated')::text, true);
  IF NOT EXISTS(SELECT 1 FROM public.stock_products WHERE id=product) THEN RAISE EXCEPTION 'FAIL: catalog not visible'; END IF;
  -- 5. Chef stocks his own base; photo preserved; repeated scan is not counted twice.
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub',chef,'role','authenticated')::text, true);
  item := public.adjust_catalog_stock(product,chef_base,3,'B3',scan);
  item := public.adjust_catalog_stock(product,chef_base,3,'B3',scan);
  SELECT quantity,photo_url INTO qty,photo FROM public.stock_items WHERE product_id=product AND base_id=chef_base;
  IF qty<>3 OR photo IS DISTINCT FROM 'photo-test.jpg' THEN RAISE EXCEPTION 'FAIL: local stock % %',qty,photo; END IF;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub',director,'role','authenticated')::text, true);
  UPDATE public.stock_items SET quantity=4, photo_url=NULL WHERE product_id=product AND base_id=chef_base;
  IF (SELECT photo_url FROM public.stock_items WHERE product_id=product AND base_id=chef_base) IS DISTINCT FROM 'photo-test.jpg' THEN RAISE EXCEPTION 'FAIL: photo erased'; END IF;
  -- 6. Chef cannot touch another base.
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub',chef,'role','authenticated')::text, true);
  failed := false;
  BEGIN item := public.adjust_catalog_stock(product,other_base,1,'',gen_random_uuid()); EXCEPTION WHEN insufficient_privilege THEN failed := true; END;
  IF NOT failed THEN RAISE EXCEPTION 'FAIL: other base write'; END IF;
  -- 7. Cannot remove more than available.
  failed := false;
  BEGIN item := public.adjust_catalog_stock(product,chef_base,-10,'',gen_random_uuid()); EXCEPTION WHEN raise_exception THEN failed := true; END;
  IF NOT failed THEN RAISE EXCEPTION 'FAIL: negative stock'; END IF;
  -- 8. Direction can stock any base.
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub',director,'role','authenticated')::text, true);
  item := public.adjust_catalog_stock(product,other_base,2,'',gen_random_uuid());
  IF (SELECT count(*) FROM public.stock_items WHERE product_id=product)<>2 OR (SELECT count(*) FROM public.stock_products WHERE name=fixture)<>1 THEN RAISE EXCEPTION 'FAIL: duplicated catalog'; END IF;
  RAISE EXCEPTION 'TEST PASS (rolled back)';
END $$;
