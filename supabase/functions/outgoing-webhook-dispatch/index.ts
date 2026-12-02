import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { z } from 'npm:zod@3.23.8';
import { adminClient, type Admin } from '../_shared/marevo.ts';
import { buildFormInspections, type FormRow } from '../_shared/checkinInspections.ts';

/**
 * Webhooks sortants Corail -> Marevo Booking (ou toute URL configurée dans
 * public.outgoing_webhooks). Appelée par les déclencheurs de la base
 * (jeton interne) ou depuis l'app (renvoi / test, utilisateur connecté).
 */
const EVENTS = ['checkin_started', 'checkin_completed', 'checkout_completed', 'checkin_deleted'] as const;
const BodySchema = z.object({
  action: z.enum(['event', 'resend', 'test']),
  event: z.enum(EVENTS).optional(),
  checkin_form_id: z.string().uuid().optional(),
  snapshot: z.record(z.unknown()).nullable().optional(),
});

const RETRY_DELAYS_MS = [2000, 5000, 10000]; // 3 nouvelles tentatives, attente croissante
const SANDBOX_FORM_ID = '00000000-0000-0000-0000-000000000000';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function buildPayload(admin: Admin, event: string, formId: string, snapshot?: Record<string, unknown> | null) {
  const { data: form } = await admin
    .from('administrative_checkin_forms')
    .select('id, status, marevo_booking_id, boat_id, planned_start_date, planned_end_date, updated_at, used_at')
    .eq('id', formId)
    .maybeSingle();

  if (!form) {
    // Fiche supprimée : on envoie l'instantané pris par le déclencheur.
    return {
      event,
      checkin_form_id: formId,
      booking_id: (snapshot?.marevo_booking_id as string) ?? null,
      status: event === 'checkin_deleted' ? 'deleted' : ((snapshot?.status as string) ?? null),
      checkin_inspection: null,
      checkout_inspection: null,
      dates: {
        checkin: (snapshot?.planned_start_date as string) ?? null,
        checkout: (snapshot?.planned_end_date as string) ?? null,
      },
      sent_at: new Date().toISOString(),
    };
  }

  const built = await buildFormInspections(admin, form as FormRow);
  // Corps léger : une seule liste de points de contrôle (pas d'alias dupliqués).
  const slim = (i: typeof built.checkin) => {
    if (!i) return null;
    const { checklist_items: _a, checklistItems: _b, item_details: _c, item_summary: _d, ...rest } = i;
    return rest;
  };
  const checkin = slim(built.checkin);
  const checkout = slim(built.checkout);
  return {
    event,
    checkin_form_id: form.id,
    booking_id: form.marevo_booking_id,
    status: form.status,
    checkin_inspection: checkin,
    checkout_inspection: checkout,
    // Dossiers complets (état des lieux + certificat de signature) à classer dans les documents de la réservation.
    documents: ([['checkin', checkin?.dossier], ['checkout', checkout?.dossier]] as const)
      .filter(([, d]) => !!d)
      .map(([t, d]) => ({ ...d, booking_id: form.marevo_booking_id, inspection_type: t })),
    dates: {
      checkin: checkin?.completed_at ?? form.used_at ?? form.planned_start_date,
      checkout: checkout?.completed_at ?? form.planned_end_date,
    },
    sent_at: new Date().toISOString(),
  };
}

async function deliver(admin: Admin, hook: { id: string; url: string; secret: string }, payload: Record<string, unknown>, isTest: boolean) {
  const url = new URL(hook.url);
  url.searchParams.set('token', hook.secret);
  let last = { ok: false, status: 0 as number, error: '' };
  for (let attempt = 1; attempt <= RETRY_DELAYS_MS.length + 1; attempt++) {
    let status = 0; let text = ''; let error: string | null = null;
    try {
      const res = await fetch(url.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-webhook-secret': hook.secret },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15000),
      });
      status = res.status;
      text = (await res.text()).slice(0, 2000);
      if (!res.ok) error = `HTTP ${status}`;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    const ok = status >= 200 && status < 300;
    await admin.from('outgoing_webhook_deliveries').insert({
      webhook_id: hook.id,
      event: payload.event as string,
      checkin_form_id: isTest ? null : (payload.checkin_form_id as string),
      attempt,
      status_code: status || null,
      success: ok,
      error: ok ? null : error,
      response_body: text || null,
      payload,
      is_test: isTest,
    });
    last = { ok, status, error: error ?? '' };
    if (ok) break;
    if (attempt <= RETRY_DELAYS_MS.length) await sleep(RETRY_DELAYS_MS[attempt - 1]);
  }
  return { webhook_id: hook.id, ...last };
}

async function staffUser(req: Request): Promise<string | null> {
  const auth = req.headers.get('authorization');
  if (!auth) return null;
  const client = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: auth } },
  });
  const { data } = await client.auth.getUser();
  if (!data.user) return null;
  const { data: role } = await client.rpc('get_user_role');
  return ['direction', 'chef_base', 'administratif'].includes(role as string) ? (role as string) : null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const parsed = BodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return json({ error: parsed.error.flatten().fieldErrors }, 400);
  const body = parsed.data;
  const admin = adminClient();

  // Authentification : jeton interne (déclencheurs) ou utilisateur staff.
  if (body.action === 'event') {
    const { data: internal } = await admin.from('outgoing_webhook_internal').select('dispatch_token').eq('singleton', true).maybeSingle();
    const token = req.headers.get('x-dispatch-token');
    if (!internal?.dispatch_token || token !== internal.dispatch_token) return json({ error: 'unauthorized' }, 401);
  } else {
    const role = await staffUser(req);
    if (!role) return json({ error: 'unauthorized' }, 401);
    if (body.action === 'test' && role !== 'direction') return json({ error: 'forbidden' }, 403);
  }

  const { data: hooks, error } = await admin.from('outgoing_webhooks').select('id, url, secret, events').eq('active', true);
  if (error) return json({ error: error.message }, 500);

  if (body.action === 'test') {
    const payload = {
      event: 'checkout_completed',
      test: true,
      checkin_form_id: SANDBOX_FORM_ID,
      booking_id: 'TEST-BOOKING',
      status: 'completed',
      checkin_inspection: { id: 'test-checkin', type: 'checkin', date: new Date().toISOString(), completed_at: new Date().toISOString(), technician_name: 'Technicien test', customer_name: 'Client test', items: [], summary: { total: 0, ok: 0, needs_repair: 0, not_checked: 0 }, signatures: { technician: { name: 'Technicien test', signed_at: new Date().toISOString(), url: null }, customer: { name: 'Client test', signed_at: new Date().toISOString(), url: null } } },
      checkout_inspection: { id: 'test-checkout', type: 'checkout', date: new Date().toISOString(), completed_at: new Date().toISOString(), technician_name: 'Technicien test', customer_name: 'Client test', items: [{ id: 'test-item', name: 'Moteur bâbord', category: 'Moteurs', status: 'ok', notes: null, photo_url: null }], summary: { total: 1, ok: 1, needs_repair: 0, not_checked: 0 }, signatures: { technician: { name: 'Technicien test', signed_at: new Date().toISOString(), url: null }, customer: { name: 'Client test', signed_at: new Date().toISOString(), url: null } } },
      dates: { checkin: new Date().toISOString(), checkout: new Date().toISOString() },
      sent_at: new Date().toISOString(),
    };
    if (!hooks?.length) return json({ success: false, error: 'Aucun webhook actif configuré' }, 400);
    const results = [];
    for (const h of hooks) results.push(await deliver(admin, h, payload, true));
    return json({ success: results.every((r) => r.ok), results, payload });
  }

  if (!body.checkin_form_id) return json({ error: { checkin_form_id: ['Requis'] } }, 400);

  let event = body.event;
  if (!event) {
    // Renvoi sans événement précisé : on déduit l'état actuel de la fiche.
    const { data: f } = await admin.from('administrative_checkin_forms').select('status').eq('id', body.checkin_form_id).maybeSingle();
    event = !f ? 'checkin_deleted' : f.status === 'completed' ? 'checkout_completed' : f.status === 'used' ? 'checkin_completed' : 'checkin_started';
  }

  const targets = (hooks ?? []).filter((h) => (h.events as string[]).includes(event!));
  if (!targets.length) return json({ success: true, skipped: 'no_active_webhook_for_event', event });

  // Laisse le temps à la checklist d'être enregistrée avant de construire le corps.
  if (body.action === 'event' && event !== 'checkin_deleted') await sleep(3000);

  const payload = await buildPayload(admin, event, body.checkin_form_id, body.snapshot ?? null);
  const results = [];
  for (const h of targets) results.push(await deliver(admin, h, payload, false));
  return json({ success: results.every((r) => r.ok), event, results });
});
