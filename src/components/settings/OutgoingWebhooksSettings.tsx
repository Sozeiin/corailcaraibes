import { parseDateOnly } from '@/lib/dateUtils';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Loader2, RefreshCw, Send, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { resendCheckinEvent } from '@/lib/outgoingWebhooks';

const EVENTS = [
  { id: 'checkin_started', label: 'Début de check-in' },
  { id: 'checkin_completed', label: 'Check-in terminé' },
  { id: 'checkout_completed', label: 'Check-out terminé' },
  { id: 'checkin_deleted', label: 'Fiche supprimée' },
];

type Hook = { id: string; name: string; url: string; secret: string; events: string[]; active: boolean };

export function OutgoingWebhooksSettings() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const isDirection = user?.role === 'direction';
  const [name, setName] = useState('Marevo Booking');
  const [url, setUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [events, setEvents] = useState<string[]>(EVENTS.map((e) => e.id));
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [resending, setResending] = useState<string | null>(null);
  const [onlyFailures, setOnlyFailures] = useState(false);

  const { data: hooks = [] } = useQuery({
    queryKey: ['outgoing-webhooks', user?.id],
    enabled: !!user?.id && isDirection,
    queryFn: async () => {
      const { data, error } = await supabase.from('outgoing_webhooks').select('*').order('created_at');
      if (error) throw error;
      return data as Hook[];
    },
  });

  const { data: deliveries = [], isFetching, refetch } = useQuery({
    queryKey: ['outgoing-webhook-deliveries', user?.id, onlyFailures],
    enabled: !!user?.id,
    queryFn: async () => {
      let q = supabase.from('outgoing_webhook_deliveries')
        .select('id, created_at, event, checkin_form_id, status_code, attempt, success, error, is_test')
        .order('created_at', { ascending: false }).limit(100);
      if (onlyFailures) q = q.eq('success', false);
      const { data, error } = await q;
      if (error) throw error;
      return data;
    },
  });

  const addHook = async () => {
    if (!/^https:\/\//.test(url.trim()) || !secret.trim()) {
      toast.error('Adresse https et secret obligatoires');
      return;
    }
    setSaving(true);
    const { error } = await supabase.from('outgoing_webhooks').insert({ name, url: url.trim(), secret: secret.trim(), events, active: true });
    setSaving(false);
    if (error) return toast.error(error.message);
    setUrl(''); setSecret('');
    toast.success('Webhook ajouté');
    qc.invalidateQueries({ queryKey: ['outgoing-webhooks'] });
  };

  const updateHook = async (id: string, patch: Partial<Hook>) => {
    const { error } = await supabase.from('outgoing_webhooks').update(patch).eq('id', id);
    if (error) return toast.error(error.message);
    qc.invalidateQueries({ queryKey: ['outgoing-webhooks'] });
  };

  const deleteHook = async (id: string) => {
    const { error } = await supabase.from('outgoing_webhooks').delete().eq('id', id);
    if (error) return toast.error(error.message);
    qc.invalidateQueries({ queryKey: ['outgoing-webhooks'] });
  };

  const sendTest = async () => {
    setTesting(true);
    const { data, error } = await supabase.functions.invoke('outgoing-webhook-dispatch', { body: { action: 'test' } });
    setTesting(false);
    if (error) toast.error('Test impossible : ' + error.message);
    else if (data?.success) toast.success('Événement de test reçu par le destinataire');
    else toast.error('Le destinataire a refusé le test (voir le journal)');
    refetch();
  };

  const resend = async (formId: string) => {
    setResending(formId);
    await resendCheckinEvent(formId);
    setResending(null);
    refetch();
  };

  const failures = deliveries.filter((d) => !d.success).length;

  return (
    <div className="space-y-6">
      {isDirection && (
        <Card>
          <CardHeader>
            <CardTitle>Webhooks sortants (check-in / check-out)</CardTitle>
            <CardDescription>
              Corail envoie automatiquement chaque événement de fiche à ces adresses. Le secret est transmis dans
              le paramètre <code>token</code> et l'en-tête <code>x-webhook-secret</code>.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {hooks.map((h) => (
              <div key={h.id} className="space-y-3 rounded-lg border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium">{h.name}</p>
                    <p className="truncate font-mono text-xs text-muted-foreground">{h.url}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Switch checked={h.active} onCheckedChange={(v) => updateHook(h.id, { active: v })} />
                    <Button variant="ghost" size="icon" onClick={() => deleteHook(h.id)} aria-label="Supprimer le webhook">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-4">
                  {EVENTS.map((e) => (
                    <label key={e.id} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={h.events.includes(e.id)}
                        onCheckedChange={(v) => updateHook(h.id, {
                          events: v ? [...h.events, e.id] : h.events.filter((x) => x !== e.id),
                        })}
                      />
                      {e.label}
                    </label>
                  ))}
                </div>
              </div>
            ))}

            <div className="grid gap-3 rounded-lg border border-dashed p-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="wh-name">Nom</Label>
                <Input id="wh-name" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="wh-url">Adresse de réception</Label>
                <Input id="wh-url" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="wh-secret">Secret</Label>
                <Input id="wh-secret" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} />
              </div>
              <div className="flex flex-wrap gap-4 sm:col-span-2">
                {EVENTS.map((e) => (
                  <label key={e.id} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={events.includes(e.id)}
                      onCheckedChange={(v) => setEvents(v ? [...events, e.id] : events.filter((x) => x !== e.id))}
                    />
                    {e.label}
                  </label>
                ))}
              </div>
              <div className="sm:col-span-2">
                <Button onClick={addHook} disabled={saving}>
                  {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Ajouter le webhook
                </Button>
              </div>
            </div>

            <Button variant="outline" onClick={sendTest} disabled={testing || !hooks.some((h) => h.active)}>
              {testing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
              Envoyer un événement de test
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Journal des envois</CardTitle>
              <CardDescription>
                {failures > 0 ? `${failures} échec(s) dans les 100 derniers envois` : 'Derniers envois'}
              </CardDescription>
            </div>
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={onlyFailures} onCheckedChange={setOnlyFailures} /> Échecs seulement
              </label>
              <Button variant="ghost" size="icon" onClick={() => refetch()} aria-label="Actualiser">
                <RefreshCw className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {deliveries.length === 0 ? (
            <p className="text-sm text-muted-foreground">Aucun envoi pour le moment.</p>
          ) : (
            <div className="space-y-2">
              {deliveries.map((d) => (
                <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={d.success ? 'default' : 'destructive'}>{d.status_code ?? 'erreur'}</Badge>
                    <span className="font-medium">{d.event}</span>
                    {d.is_test && <Badge variant="outline">test</Badge>}
                    <span className="text-muted-foreground">tentative {d.attempt}</span>
                    <span className="text-muted-foreground">
                      {format(parseDateOnly(d.created_at), 'dd/MM/yyyy HH:mm:ss', { locale: fr })}
                    </span>
                    {d.checkin_form_id && <span className="font-mono text-xs text-muted-foreground">{d.checkin_form_id.slice(0, 8)}…</span>}
                    {!d.success && d.error && <span className="text-destructive">{d.error}</span>}
                  </div>
                  {d.checkin_form_id && (
                    <Button size="sm" variant="outline" onClick={() => resend(d.checkin_form_id!)} disabled={resending === d.checkin_form_id}>
                      {resending === d.checkin_form_id && <Loader2 className="mr-2 h-3 w-3 animate-spin" />}
                      Renvoyer l'événement
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
