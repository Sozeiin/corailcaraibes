REVOKE ALL ON FUNCTION public.outgoing_webhook_form_trigger() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.outgoing_webhook_checkin_started_trigger() FROM PUBLIC, anon, authenticated;
CREATE POLICY "No client access to internal webhook token" ON public.outgoing_webhook_internal
  FOR ALL TO authenticated USING (false) WITH CHECK (false);