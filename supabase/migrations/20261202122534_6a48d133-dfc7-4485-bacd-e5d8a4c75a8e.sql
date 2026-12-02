CREATE TABLE public.outgoing_webhooks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL DEFAULT 'Marevo Booking',
  url text NOT NULL,
  secret text NOT NULL,
  events text[] NOT NULL DEFAULT ARRAY['checkin_started','checkin_completed','checkout_completed','checkin_deleted'],
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.outgoing_webhooks TO authenticated;
GRANT ALL ON public.outgoing_webhooks TO service_role;
ALTER TABLE public.outgoing_webhooks ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Direction manages outgoing webhooks" ON public.outgoing_webhooks
  FOR ALL TO authenticated
  USING (public.get_user_role() = 'direction')
  WITH CHECK (public.get_user_role() = 'direction');

CREATE TABLE public.outgoing_webhook_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  webhook_id uuid REFERENCES public.outgoing_webhooks(id) ON DELETE SET NULL,
  event text NOT NULL,
  checkin_form_id uuid,
  attempt integer NOT NULL DEFAULT 1,
  status_code integer,
  success boolean NOT NULL DEFAULT false,
  error text,
  response_body text,
  payload jsonb,
  is_test boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX outgoing_webhook_deliveries_created_idx ON public.outgoing_webhook_deliveries (created_at DESC);
CREATE INDEX outgoing_webhook_deliveries_form_idx ON public.outgoing_webhook_deliveries (checkin_form_id);
GRANT SELECT ON public.outgoing_webhook_deliveries TO authenticated;
GRANT ALL ON public.outgoing_webhook_deliveries TO service_role;
ALTER TABLE public.outgoing_webhook_deliveries ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Staff can read webhook deliveries" ON public.outgoing_webhook_deliveries
  FOR SELECT TO authenticated
  USING (public.get_user_role() IN ('direction','chef_base','administratif'));

-- Jeton interne (jamais exposé) utilisé par les déclencheurs pour appeler la fonction d'envoi.
CREATE TABLE public.outgoing_webhook_internal (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  dispatch_token text NOT NULL DEFAULT encode(extensions.gen_random_bytes(32), 'hex')
);
GRANT ALL ON public.outgoing_webhook_internal TO service_role;
ALTER TABLE public.outgoing_webhook_internal ENABLE ROW LEVEL SECURITY;
INSERT INTO public.outgoing_webhook_internal (singleton) VALUES (true);

CREATE OR REPLACE FUNCTION public.update_outgoing_webhooks_updated_at()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END; $$;
CREATE TRIGGER trg_outgoing_webhooks_updated_at BEFORE UPDATE ON public.outgoing_webhooks
FOR EACH ROW EXECUTE FUNCTION public.update_outgoing_webhooks_updated_at();

-- Envoi asynchrone : ne bloque jamais l'enregistrement de la fiche.
CREATE OR REPLACE FUNCTION public.emit_outgoing_webhook(p_event text, p_form_id uuid, p_snapshot jsonb DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_token text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.outgoing_webhooks WHERE active AND p_event = ANY(events)) THEN
    RETURN;
  END IF;
  SELECT dispatch_token INTO v_token FROM public.outgoing_webhook_internal WHERE singleton;
  PERFORM net.http_post(
    url := 'https://gdhiiynmlokocelkqsiz.supabase.co/functions/v1/outgoing-webhook-dispatch',
    headers := jsonb_build_object('Content-Type','application/json','x-dispatch-token', v_token),
    body := jsonb_build_object('action','event','event',p_event,'checkin_form_id',p_form_id,'snapshot',p_snapshot),
    timeout_milliseconds := 60000
  );
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'emit_outgoing_webhook failed: %', SQLERRM;
END; $$;
REVOKE ALL ON FUNCTION public.emit_outgoing_webhook(text, uuid, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.outgoing_webhook_form_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.emit_outgoing_webhook('checkin_deleted', OLD.id,
      jsonb_build_object('status', OLD.status, 'planned_start_date', OLD.planned_start_date,
        'planned_end_date', OLD.planned_end_date, 'boat_id', OLD.boat_id, 'marevo_booking_id', OLD.marevo_booking_id));
    RETURN OLD;
  END IF;
  IF NEW.status = 'used' AND OLD.status IS DISTINCT FROM 'used' THEN
    PERFORM public.emit_outgoing_webhook('checkin_completed', NEW.id);
  ELSIF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' THEN
    PERFORM public.emit_outgoing_webhook('checkout_completed', NEW.id);
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN COALESCE(NEW, OLD);
END; $$;
CREATE TRIGGER trg_outgoing_webhook_form
AFTER UPDATE OR DELETE ON public.administrative_checkin_forms
FOR EACH ROW EXECUTE FUNCTION public.outgoing_webhook_form_trigger();

-- Début de check-in : premier brouillon de check-in enregistré pour un bateau ayant une fiche prête.
CREATE OR REPLACE FUNCTION public.outgoing_webhook_checkin_started_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_form uuid;
BEGIN
  IF NEW.checklist_type = 'checkin' AND NEW.boat_id IS NOT NULL THEN
    SELECT id INTO v_form FROM public.administrative_checkin_forms
     WHERE boat_id = NEW.boat_id AND status = 'ready'
     ORDER BY planned_start_date ASC NULLS LAST LIMIT 1;
    IF v_form IS NOT NULL THEN
      PERFORM public.emit_outgoing_webhook('checkin_started', v_form);
    END IF;
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END; $$;
CREATE TRIGGER trg_outgoing_webhook_checkin_started
AFTER INSERT ON public.checkin_drafts
FOR EACH ROW EXECUTE FUNCTION public.outgoing_webhook_checkin_started_trigger();