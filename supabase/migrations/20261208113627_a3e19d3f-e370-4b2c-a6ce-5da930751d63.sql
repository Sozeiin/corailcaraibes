ALTER TABLE public.stock_movements DROP CONSTRAINT stock_movements_movement_type_check;
CREATE FUNCTION maintenance_private.validate_stock_movement_type() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.movement_type NOT IN ('outbound_distribution','inbound_distribution','outbound_intervention') THEN RAISE EXCEPTION 'Type de mouvement de stock invalide'; END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION maintenance_private.validate_stock_movement_type() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER validate_stock_movement_type BEFORE INSERT OR UPDATE ON public.stock_movements FOR EACH ROW EXECUTE FUNCTION maintenance_private.validate_stock_movement_type();
-- Transactional integration tests. All fixtures, notifications and stock changes
-- roll back in the inner subtransaction; no business data is left behind.
DO $tests$
DECLARE
 tech uuid; chef uuid; other_tech uuid; other_chef uuid; mt_tech uuid;
 item uuid; foreign_item uuid; intervention uuid; other_intervention uuid; part uuid; second_part uuid;
 before_qty integer; n integer; denied boolean; before_notifications integer;
 gd constant uuid := '550e8400-e29b-41d4-a716-446655440002';
 mt constant uuid := '550e8400-e29b-41d4-a716-446655440001';
BEGIN
 SELECT p.id INTO tech FROM public.profiles p JOIN public.user_roles r ON r.user_id=p.id WHERE p.base_id=gd AND r.role='technicien' LIMIT 1;
 SELECT p.id INTO other_tech FROM public.profiles p JOIN public.user_roles r ON r.user_id=p.id WHERE p.base_id=gd AND r.role='technicien' AND p.id<>tech LIMIT 1;
 SELECT p.id INTO chef FROM public.profiles p JOIN public.user_roles r ON r.user_id=p.id WHERE p.base_id=gd AND r.role='chef_base' LIMIT 1;
 SELECT p.id INTO other_chef FROM public.profiles p JOIN public.user_roles r ON r.user_id=p.id WHERE p.base_id=mt AND r.role='chef_base' LIMIT 1;
 SELECT p.id INTO mt_tech FROM public.profiles p JOIN public.user_roles r ON r.user_id=p.id WHERE p.base_id=mt AND r.role='technicien' LIMIT 1;
 SELECT id,quantity INTO item,before_qty FROM public.stock_items WHERE base_id=gd ORDER BY quantity DESC LIMIT 1;
 SELECT id INTO foreign_item FROM public.stock_items WHERE base_id=mt LIMIT 1;
 IF tech IS NULL OR chef IS NULL OR other_tech IS NULL OR other_chef IS NULL OR mt_tech IS NULL OR item IS NULL OR foreign_item IS NULL THEN RAISE EXCEPTION 'Test fixtures unavailable'; END IF;
 BEGIN
  PERFORM set_config('request.jwt.claim.sub',tech::text,true);
  SET LOCAL ROLE authenticated;
  IF NOT public.intervention_parts_require_approval(gd) OR public.intervention_parts_require_approval(mt) THEN RAISE EXCEPTION 'FAIL: Guadeloupe-only rule'; END IF;
  INSERT INTO public.interventions(title,base_id,technician_id,status) VALUES('__TEST_APPROVAL_ROLLBACK__',gd,tech,'in_progress') RETURNING id INTO intervention;
  INSERT INTO public.intervention_parts(intervention_id,stock_item_id,part_name,quantity,unit_cost,approval_status) VALUES(intervention,item,'Test pièce',2,4,'approved') RETURNING id INTO part;
  IF (SELECT approval_status FROM public.intervention_parts WHERE id=part)<>'pending' THEN RAISE EXCEPTION 'FAIL: technician insert cannot self-approve'; END IF;
  IF (SELECT quantity FROM public.stock_items WHERE id=item)<>before_qty THEN RAISE EXCEPTION 'FAIL: pending decremented stock'; END IF;
  IF (SELECT quantity FROM public.stock_reservations WHERE intervention_part_id=part)<>2 THEN RAISE EXCEPTION 'FAIL: missing reservation'; END IF;
  UPDATE public.intervention_parts SET quantity=3 WHERE id=part;
  IF (SELECT quantity FROM public.stock_reservations WHERE intervention_part_id=part)<>3 THEN RAISE EXCEPTION 'FAIL: reservation did not follow edit'; END IF;
  UPDATE public.interventions SET status='completed' WHERE id=intervention;
  IF (SELECT quantity FROM public.stock_items WHERE id=item)<>before_qty THEN RAISE EXCEPTION 'FAIL: completion blocked or removed stock'; END IF;
  denied:=false;
  BEGIN PERFORM public.approve_intervention_part(part,3); EXCEPTION WHEN OTHERS THEN denied:=true; END;
  IF NOT denied THEN RAISE EXCEPTION 'FAIL: technician approved own request'; END IF;
  denied:=false;
  BEGIN UPDATE public.intervention_parts SET approval_status='approved' WHERE id=part; EXCEPTION WHEN OTHERS THEN denied:=true; END;
  IF NOT denied THEN RAISE EXCEPTION 'FAIL: direct status escalation'; END IF;
  denied:=false;
  BEGIN UPDATE public.intervention_parts SET stock_item_id=foreign_item WHERE id=part; EXCEPTION WHEN OTHERS THEN denied:=true; END;
  IF NOT denied THEN RAISE EXCEPTION 'FAIL: cross-base stock item accepted'; END IF;
  denied:=false;
  BEGIN UPDATE public.interventions SET base_id=mt WHERE id=intervention; EXCEPTION WHEN OTHERS THEN denied:=true; END;
  IF NOT denied THEN RAISE EXCEPTION 'FAIL: intervention base changed'; END IF;
  PERFORM set_config('request.jwt.claim.sub',other_tech::text,true);
  denied:=false;
  BEGIN UPDATE public.intervention_parts SET quantity=4 WHERE id=part; EXCEPTION WHEN OTHERS THEN denied:=true; END;
  IF NOT denied THEN RAISE EXCEPTION 'FAIL: another technician edited request'; END IF;
  denied:=false;
  BEGIN DELETE FROM public.stock_reservations WHERE intervention_part_id=part; GET DIAGNOSTICS n=ROW_COUNT; denied:=n=0; EXCEPTION WHEN OTHERS THEN denied:=true; END;
  IF NOT denied THEN RAISE EXCEPTION 'FAIL: managed reservation deleted directly'; END IF;
  PERFORM set_config('request.jwt.claim.sub',other_chef::text,true);
  denied:=false;
  BEGIN PERFORM public.approve_intervention_part(part,3); EXCEPTION WHEN OTHERS THEN denied:=true; END;
  IF NOT denied THEN RAISE EXCEPTION 'FAIL: foreign chef approved'; END IF;
  SELECT count(*) INTO n FROM public.intervention_parts WHERE id=part;
  IF n<>0 THEN RAISE EXCEPTION 'FAIL: foreign base can read pending request'; END IF;
  PERFORM set_config('request.jwt.claim.sub',chef::text,true);
  IF public.intervention_parts_require_approval(gd) THEN RAISE EXCEPTION 'FAIL: chef required approval'; END IF;
  SELECT count(*) INTO n FROM public.notifications WHERE user_id=chef AND data->>'part_id'=part::text;
  IF n<>1 THEN RAISE EXCEPTION 'FAIL: chef notification missing'; END IF;
  PERFORM public.approve_intervention_part(part,3);
  IF (SELECT quantity FROM public.stock_items WHERE id=item)<>before_qty-3 THEN RAISE EXCEPTION 'FAIL: approval must decrement exactly 3'; END IF;
  IF EXISTS(SELECT 1 FROM public.stock_reservations WHERE intervention_part_id=part) THEN RAISE EXCEPTION 'FAIL: reservation not released'; END IF;
  IF (SELECT approved_by FROM public.intervention_parts WHERE id=part)<>chef THEN RAISE EXCEPTION 'FAIL: wrong validator'; END IF;
  SELECT count(*) INTO n FROM public.stock_movements WHERE notes LIKE '%'||part::text||'%' AND qty=-3 AND actor=chef;
  IF n<>1 THEN RAISE EXCEPTION 'FAIL: audited movement missing or duplicated'; END IF;
  denied:=false;
  BEGIN PERFORM public.approve_intervention_part(part,3); EXCEPTION WHEN OTHERS THEN denied:=true; END;
  IF NOT denied OR (SELECT quantity FROM public.stock_items WHERE id=item)<>before_qty-3 THEN RAISE EXCEPTION 'FAIL: double approval'; END IF;
  PERFORM set_config('request.jwt.claim.sub',tech::text,true);
  denied:=false;
  BEGIN UPDATE public.intervention_parts SET quantity=4 WHERE id=part; EXCEPTION WHEN OTHERS THEN denied:=true; END;
  IF NOT denied THEN RAISE EXCEPTION 'FAIL: approved piece edited'; END IF;
  INSERT INTO public.intervention_parts(intervention_id,stock_item_id,part_name,quantity,unit_cost) VALUES(intervention,item,'Test refus',2,4) RETURNING id INTO second_part;
  PERFORM set_config('request.jwt.claim.sub',chef::text,true);
  denied:=false;
  BEGIN PERFORM public.reject_intervention_part(second_part,''); EXCEPTION WHEN OTHERS THEN denied:=true; END;
  IF NOT denied THEN RAISE EXCEPTION 'FAIL: refusal without reason'; END IF;
  -- Atomic group test: a valid pending piece plus an already approved one.
  denied:=false;
  BEGIN PERFORM public.review_intervention_parts(jsonb_build_array(jsonb_build_object('id',second_part,'quantity',2,'reject',false),jsonb_build_object('id',part,'quantity',3,'reject',false))); EXCEPTION WHEN OTHERS THEN denied:=true; END;
  IF NOT denied OR (SELECT approval_status FROM public.intervention_parts WHERE id=second_part)<>'pending' OR (SELECT quantity FROM public.stock_items WHERE id=item)<>before_qty-3 THEN RAISE EXCEPTION 'FAIL: group operation partially committed'; END IF;
  PERFORM public.reject_intervention_part(second_part,'Quantité non utilisée');
  IF (SELECT quantity FROM public.stock_items WHERE id=item)<>before_qty-3 OR EXISTS(SELECT 1 FROM public.stock_reservations WHERE intervention_part_id=second_part) THEN RAISE EXCEPTION 'FAIL: rejected part changed stock or kept reservation'; END IF;
  -- Chef added pieces are approved and removed automatically, not left pending.
  INSERT INTO public.intervention_parts(intervention_id,stock_item_id,part_name,quantity,unit_cost) VALUES(intervention,item,'Test chef',1,4) RETURNING id INTO second_part;
  IF (SELECT approval_status FROM public.intervention_parts WHERE id=second_part)<>'approved' OR (SELECT quantity FROM public.stock_items WHERE id=item)<>before_qty-4 THEN RAISE EXCEPTION 'FAIL: chef automatic approval'; END IF;
  PERFORM set_config('request.jwt.claim.sub',tech::text,true);
  SELECT count(*) INTO n FROM public.notifications WHERE user_id=tech AND type='intervention_part_rejected' AND data->>'intervention_id'=intervention::text;
  IF n<>1 THEN RAISE EXCEPTION 'FAIL: refusal notification missing'; END IF;
  -- Save failure must not leave the first inserted piece behind.
  SELECT count(*) INTO before_notifications FROM public.intervention_parts WHERE intervention_id=intervention;
  denied:=false;
  BEGIN PERFORM public.save_intervention_parts(intervention,jsonb_build_array(jsonb_build_object('part_name','Valid first','stock_item_id',item,'quantity',1,'unit_cost',1),jsonb_build_object('part_name','Invalid second','stock_item_id',foreign_item,'quantity',1,'unit_cost',1))); EXCEPTION WHEN OTHERS THEN denied:=true; END;
  SELECT count(*) INTO n FROM public.intervention_parts WHERE intervention_id=intervention;
  IF NOT denied OR n<>before_notifications THEN RAISE EXCEPTION 'FAIL: part save partially committed'; END IF;
  PERFORM set_config('request.jwt.claim.sub',mt_tech::text,true);
  IF public.intervention_parts_require_approval(mt) THEN RAISE EXCEPTION 'FAIL: Martinique technician requires approval'; END IF;
  INSERT INTO public.interventions(title,base_id,technician_id,status) VALUES('__TEST_OTHER_BASE_ROLLBACK__',mt,mt_tech,'in_progress') RETURNING id INTO other_intervention;
  INSERT INTO public.intervention_parts(intervention_id,stock_item_id,part_name,quantity,unit_cost) VALUES(other_intervention,foreign_item,'Test autre base',1,1) RETURNING id INTO second_part;
  IF (SELECT approval_managed FROM public.intervention_parts WHERE id=second_part) THEN RAISE EXCEPTION 'FAIL: other base behavior changed'; END IF;
  RAISE EXCEPTION USING ERRCODE='PZ001', MESSAGE='all approval integration tests passed; rolling back fixtures';
 EXCEPTION WHEN SQLSTATE 'PZ001' THEN RAISE NOTICE 'PASS: scope, pending stock, reservation, completion, ownership, escalation, cross-base isolation, approval, movement, double approval, refusal, notifications, atomic save/group, and other-base preservation';
 END;
END;
$tests$;