ALTER TABLE public.interventions ADD COLUMN IF NOT EXISTS completed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL, ADD COLUMN IF NOT EXISTS completed_by_name text;
CREATE INDEX IF NOT EXISTS idx_interventions_completed_by ON public.interventions(completed_by);
CREATE OR REPLACE FUNCTION public.set_intervention_completed_by() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.status = 'completed' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'completed') THEN
    NEW.completed_by := auth.uid();
    NEW.completed_by_name := (SELECT p.name FROM public.profiles p WHERE p.id = auth.uid());
  ELSIF NEW.status IS DISTINCT FROM 'completed' THEN
    NEW.completed_by := NULL; NEW.completed_by_name := NULL;
  ELSE
    NEW.completed_by := OLD.completed_by; NEW.completed_by_name := OLD.completed_by_name;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_set_intervention_completed_by ON public.interventions;
CREATE TRIGGER trg_set_intervention_completed_by BEFORE INSERT OR UPDATE ON public.interventions FOR EACH ROW EXECUTE FUNCTION public.set_intervention_completed_by();