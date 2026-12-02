import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

/** Renvoie le dernier événement d'une fiche vers les webhooks sortants actifs. */
export async function resendCheckinEvent(checkinFormId: string) {
  const { data, error } = await supabase.functions.invoke('outgoing-webhook-dispatch', {
    body: { action: 'resend', checkin_form_id: checkinFormId },
  });
  if (error) {
    toast.error("Renvoi impossible : " + error.message);
    return null;
  }
  if (data?.skipped) toast.info('Aucun webhook actif pour cet événement');
  else if (data?.success) toast.success(`Événement « ${data.event} » renvoyé`);
  else toast.error('Le destinataire a refusé l’envoi (voir le journal des webhooks)');
  return data;
}
