CREATE FUNCTION maintenance_private.save_intervention_parts(p_intervention_id uuid,p_parts jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b uuid; item jsonb; old_part public.intervention_parts%ROWTYPE; reviewer boolean;
BEGIN
 SELECT base_id INTO b FROM public.interventions WHERE id=p_intervention_id FOR UPDATE;
 IF NOT FOUND OR auth.uid() IS NULL THEN RAISE EXCEPTION 'Intervention inaccessible'; END IF;
 reviewer:=maintenance_private.can_review_parts(b);
 IF NOT reviewer AND NOT (EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND base_id=b) AND EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=auth.uid() AND role='technicien')) THEN RAISE EXCEPTION 'Accès non autorisé'; END IF;
 IF jsonb_typeof(p_parts) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Pièces invalides'; END IF;
 FOR old_part IN SELECT * FROM public.intervention_parts WHERE intervention_id=p_intervention_id FOR UPDATE LOOP
   IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_parts) v WHERE v->>'id'=old_part.id::text) AND (NOT old_part.approval_managed OR (old_part.approval_status='pending' AND (reviewer OR old_part.requested_by=auth.uid()))) THEN DELETE FROM public.intervention_parts WHERE id=old_part.id; END IF;
 END LOOP;
 FOR item IN SELECT value FROM jsonb_array_elements(p_parts) LOOP
   IF NULLIF(item->>'id','') IS NULL THEN
     INSERT INTO public.intervention_parts(intervention_id,stock_item_id,component_id,part_name,quantity,unit_cost,notes) VALUES(p_intervention_id,NULLIF(item->>'stock_item_id','')::uuid,NULLIF(item->>'component_id','')::uuid,item->>'part_name',(item->>'quantity')::integer,(item->>'unit_cost')::numeric,item->>'notes');
   ELSE
     SELECT * INTO old_part FROM public.intervention_parts WHERE id=(item->>'id')::uuid AND intervention_id=p_intervention_id FOR UPDATE;
     IF NOT FOUND THEN RAISE EXCEPTION 'Pièce introuvable ou déjà supprimée'; END IF;
     IF NOT old_part.approval_managed OR (old_part.approval_status='pending' AND (reviewer OR old_part.requested_by=auth.uid())) THEN
       UPDATE public.intervention_parts SET stock_item_id=NULLIF(item->>'stock_item_id','')::uuid,component_id=NULLIF(item->>'component_id','')::uuid,part_name=item->>'part_name',quantity=(item->>'quantity')::integer,unit_cost=(item->>'unit_cost')::numeric,notes=item->>'notes' WHERE id=old_part.id;
     END IF;
   END IF;
 END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION maintenance_private.save_intervention_parts(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION maintenance_private.save_intervention_parts(uuid,jsonb) TO authenticated,service_role;
CREATE FUNCTION public.save_intervention_parts(p_intervention_id uuid,p_parts jsonb) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT maintenance_private.save_intervention_parts(p_intervention_id,p_parts); $$;
REVOKE ALL ON FUNCTION public.save_intervention_parts(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_intervention_parts(uuid,jsonb) TO authenticated,service_role;
DO $$ DECLARE body text; BEGIN
 SELECT pg_get_functiondef('maintenance_private.guard_part()'::regprocedure) INTO body;
 body:=replace(body,'NOT (maintenance_private.can_review_parts(v_base) OR OLD.requested_by=auth.uid())','NOT COALESCE((maintenance_private.can_review_parts(v_base) OR OLD.requested_by=auth.uid()),false)');
 EXECUTE body;
END $$;