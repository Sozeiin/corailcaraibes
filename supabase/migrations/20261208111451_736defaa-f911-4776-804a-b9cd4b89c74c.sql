CREATE FUNCTION maintenance_private.review_intervention_parts(p_decisions jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d jsonb;
BEGIN
 IF auth.uid() IS NULL OR jsonb_typeof(p_decisions)<>'array' OR jsonb_array_length(p_decisions)=0 THEN RAISE EXCEPTION 'Demande invalide'; END IF;
 -- Stable locking order avoids deadlocks when reviewers act on overlapping groups.
 FOR d IN SELECT value FROM jsonb_array_elements(p_decisions) ORDER BY value->>'id' LOOP
   IF COALESCE((d->>'reject')::boolean,false) THEN PERFORM maintenance_private.reject_intervention_part((d->>'id')::uuid,d->>'reason');
   ELSE PERFORM maintenance_private.approve_intervention_part((d->>'id')::uuid,(d->>'quantity')::integer); END IF;
 END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION maintenance_private.review_intervention_parts(jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION maintenance_private.review_intervention_parts(jsonb) TO authenticated,service_role;
CREATE FUNCTION public.review_intervention_parts(p_decisions jsonb) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT maintenance_private.review_intervention_parts(p_decisions); $$;
REVOKE ALL ON FUNCTION public.review_intervention_parts(jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.review_intervention_parts(jsonb) TO authenticated,service_role;
CREATE FUNCTION maintenance_private.guard_intervention_base() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.base_id IS DISTINCT FROM OLD.base_id AND EXISTS(SELECT 1 FROM public.intervention_parts WHERE intervention_id=OLD.id AND approval_managed) THEN RAISE EXCEPTION 'La base ne peut pas changer après une demande de sortie de pièces'; END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION maintenance_private.guard_intervention_base() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER guard_intervention_parts_base BEFORE UPDATE ON public.interventions FOR EACH ROW EXECUTE FUNCTION maintenance_private.guard_intervention_base();
DO $$
DECLARE body text;
BEGIN
 SELECT pg_get_functiondef('maintenance_private.guard_part()'::regprocedure) INTO body;
 body:=replace(body,' IF TG_OP=''UPDATE'' AND (NEW.intervention_id', ' IF TG_OP=''UPDATE'' AND (to_jsonb(NEW)-''requested_by''-''approved_by'')=(to_jsonb(OLD)-''requested_by''-''approved_by'') AND (NEW.requested_by IS NOT DISTINCT FROM OLD.requested_by OR (NEW.requested_by IS NULL AND NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=OLD.requested_by))) AND (NEW.approved_by IS NOT DISTINCT FROM OLD.approved_by OR (NEW.approved_by IS NULL AND NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=OLD.approved_by))) THEN RETURN NEW; END IF;
 IF TG_OP=''UPDATE'' AND (NEW.intervention_id');
 EXECUTE body;
END $$;