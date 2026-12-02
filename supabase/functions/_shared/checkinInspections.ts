import type { Admin } from './marevo.ts';

/**
 * Builds the technical inspections (check-in / check-out) attached to an
 * administrative check-in form. Shared by the read API (marevo-webhook GET)
 * and the outgoing webhooks so both always return the same shape.
 */
export type FormRow = {
  id: string;
  status: string;
  marevo_booking_id: string | null;
  boat_id: string | null;
  planned_start_date: string | null;
  planned_end_date: string | null;
  updated_at: string | null;
};

const CHECKLIST_COLUMNS =
  'id, rental_id, checklist_type, checklist_date, overall_status, general_notes, technician_name, customer_name, signature_url, customer_signature_url, technician_signature, customer_signature, signature_date, customer_signature_date, created_at';

const SIGNED_URL_TTL = 60 * 60 * 24 * 7; // 7 jours

async function signatureUrl(admin: Admin, value: string | null): Promise<string | null> {
  if (!value) return null;
  if (value.startsWith('data:')) return null; // jamais de base64 dans les réponses
  const m = value.match(/\/signatures\/(.+?)(\?|$)/);
  const path = m ? decodeURIComponent(m[1]) : /^https?:\/\//i.test(value) ? null : value;
  if (!path) return value;
  const { data } = await admin.storage.from('signatures').createSignedUrl(path, SIGNED_URL_TTL);
  return data?.signedUrl ?? null;
}

async function photoUrl(admin: Admin, value: string | null): Promise<string | null> {
  if (!value) return null;
  if (value.startsWith('data:')) return null;
  if (/^https?:\/\//i.test(value)) return value;
  const { data } = await admin.storage.from('checklist-photos').createSignedUrl(value, SIGNED_URL_TTL);
  return data?.signedUrl ?? value;
}

const DOSSIER_BUCKET = 'checklist-dossiers';

/**
 * Dossier complet (état des lieux + certificat de signature en dernière page),
 * généré une seule fois par checklist signée puis conservé dans le stockage.
 * Renvoie un lien de téléchargement valable 7 jours.
 */
async function dossierDocument(
  admin: Admin,
  c: { id: string; checklist_type: string | null; customer_name: string | null; created_at: string },
) {
  const type = (c.checklist_type ?? '').includes('checkout') ? 'checkout' : 'checkin';
  const path = `${c.id}.html`;
  const sign = async () => (await admin.storage.from(DOSSIER_BUCKET).createSignedUrl(path, SIGNED_URL_TTL)).data?.signedUrl ?? null;
  let url = await sign();
  if (!url) {
    try {
      const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
      const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/generate-checklist-pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, apikey: key },
        body: JSON.stringify({ checklistId: c.id, customerName: c.customer_name ?? '', type }),
        signal: AbortSignal.timeout(30000),
      });
      const j = await r.json().catch(() => null);
      if (!j?.html) return null;
      await admin.storage.from(DOSSIER_BUCKET).upload(path, new Blob([j.html], { type: 'text/html;charset=utf-8' }), {
        contentType: 'text/html;charset=utf-8', upsert: true,
      });
      url = await sign();
    } catch (e) {
      console.error('dossier generation failed', c.id, e);
      return null;
    }
  }
  if (!url) return null;
  const day = (c.created_at ?? '').slice(0, 10);
  return {
    document_type: 'inspection_dossier',
    title: `Dossier complet ${type === 'checkout' ? 'check-out' : 'check-in'} avec certificat de signature électronique`,
    file_name: `Dossier_${type}_${day}_${c.id.slice(0, 8)}.html`,
    mime_type: 'text/html',
    file_url: url,
    url_expires_in_seconds: SIGNED_URL_TTL,
  };
}

export async function buildFormInspections(admin: Admin, form: FormRow) {
  // 1. Locations liées à la fiche.
  let { data: rentals } = await admin
    .from('boat_rentals')
    .select('id')
    .eq('marevo_checkin_form_id', form.id);
  if (!rentals?.length && form.boat_id && form.planned_start_date && form.planned_end_date) {
    const { data: matchingRentals } = await admin
      .from('boat_rentals')
      .select('id, marevo_checkin_form_id')
      .eq('boat_id', form.boat_id)
      .lte('start_date', form.planned_end_date)
      .gte('end_date', form.planned_start_date)
      .order('created_at', { ascending: false })
      .limit(1);
    rentals = matchingRentals ?? [];
    const matched = rentals[0] as { id: string; marevo_checkin_form_id: string | null } | undefined;
    if (matched && !matched.marevo_checkin_form_id) {
      await admin.from('boat_rentals').update({ marevo_checkin_form_id: form.id }).eq('id', matched.id);
    }
  }
  const rentalIds = (rentals ?? []).map((r: { id: string }) => r.id);

  // deno-lint-ignore no-explicit-any
  let checklists: any[] = [];
  if (rentalIds.length) {
    const { data } = await admin.from('boat_checklists').select(CHECKLIST_COLUMNS)
      .in('rental_id', rentalIds).order('created_at', { ascending: true });
    checklists = data ?? [];
  }
  if (!checklists.length && form.boat_id) {
    const completedAt = form.updated_at ?? form.planned_start_date ?? new Date().toISOString();
    const windowStart = new Date(new Date(completedAt).getTime() - 48 * 3600 * 1000).toISOString();
    const windowEnd = new Date(new Date(completedAt).getTime() + 48 * 3600 * 1000).toISOString();
    const { data } = await admin.from('boat_checklists').select(CHECKLIST_COLUMNS)
      .eq('boat_id', form.boat_id).gte('created_at', windowStart).lte('created_at', windowEnd)
      .order('created_at', { ascending: true });
    checklists = data ?? [];
  }

  // 2. Check-out orphelin : le check-out est souvent enregistré sans lien vers
  //    la location. On prend le premier check-out du bateau après le check-in
  //    de la fiche, et avant le check-in suivant de ce même bateau.
  const checkinCl = checklists.find((c) => (c.checklist_type ?? '').includes('checkin'));
  const hasCheckout = checklists.some((c) => (c.checklist_type ?? '').includes('checkout'));
  if (checkinCl && !hasCheckout && form.boat_id) {
    const [{ data: nextCheckout }, { data: nextCheckin }] = await Promise.all([
      admin.from('boat_checklists').select(CHECKLIST_COLUMNS)
        .eq('boat_id', form.boat_id).eq('checklist_type', 'checkout')
        .gt('created_at', checkinCl.created_at).order('created_at', { ascending: true }).limit(1).maybeSingle(),
      admin.from('boat_checklists').select('id, created_at')
        .eq('boat_id', form.boat_id).eq('checklist_type', 'checkin')
        .gt('created_at', checkinCl.created_at).order('created_at', { ascending: true }).limit(1).maybeSingle(),
    ]);
    if (nextCheckout && (!nextCheckin || nextCheckout.created_at < nextCheckin.created_at)) {
      checklists.push(nextCheckout);
      // Répare le lien pour les lectures suivantes.
      const rentalId = checkinCl.rental_id ?? rentalIds[0] ?? null;
      if (rentalId && !nextCheckout.rental_id) {
        await admin.from('boat_checklists').update({ rental_id: rentalId }).eq('id', nextCheckout.id);
      }
    }
  }

  // 3. Points de contrôle détaillés.
  type Item = {
    id: string; item_id: string; name: string; label: string; category: string; status: string;
    notes: string | null; photo_url: string | null; is_required: boolean; display_order: number;
  };
  const summaries: Record<string, { total: number; ok: number; needs_repair: number; not_checked: number }> = {};
  const details: Record<string, Item[]> = {};
  if (checklists.length) {
    const { data: items } = await admin
      .from('boat_checklist_items')
      .select('checklist_id, item_id, status, notes, photo_url, checklist_items!boat_checklist_items_item_id_fkey(id, name, category, is_required, display_order)')
      .in('checklist_id', checklists.map((c) => c.id));
    for (const it of items ?? []) {
      // deno-lint-ignore no-explicit-any
      const def: any = Array.isArray(it.checklist_items) ? it.checklist_items[0] : it.checklist_items;
      const s = summaries[it.checklist_id] ??= { total: 0, ok: 0, needs_repair: 0, not_checked: 0 };
      s.total += 1;
      if (it.status === 'ok') s.ok += 1;
      else if (it.status === 'needs_repair') s.needs_repair += 1;
      else s.not_checked += 1;
      (details[it.checklist_id] ??= []).push({
        id: it.item_id, item_id: it.item_id,
        name: def?.name ?? 'Point de contrôle', label: def?.name ?? 'Point de contrôle',
        category: def?.category ?? 'Autre', status: it.status ?? 'not_checked',
        notes: it.notes ?? null, photo_url: await photoUrl(admin, it.photo_url ?? null),
        is_required: def?.is_required ?? false, display_order: def?.display_order ?? 0,
      });
    }
  }

  const inspections = await Promise.all(checklists.map(async (c) => {
    const items = (details[c.id] ?? []).sort((a, b) =>
      a.category.localeCompare(b.category) || a.display_order - b.display_order);
    const summary = summaries[c.id] ?? { total: 0, ok: 0, needs_repair: 0, not_checked: 0 };
    const tsFromUrl = (u?: string | null) => {
      const mm = u ? u.match(/-(\d{13})\.(png|jpg|jpeg|webp)/i) : null;
      return mm ? new Date(Number(mm[1])).toISOString() : null;
    };
    const techSignedAt = c.signature_date ?? tsFromUrl(c.technician_signature) ?? c.created_at;
    const custSignedAt = c.customer_signature_date ?? tsFromUrl(c.customer_signature) ?? c.created_at;
    const signed = !!(c.signature_url ?? c.technician_signature) && !!(c.customer_signature_url ?? c.customer_signature);
    const [techUrl, custUrl, dossier] = await Promise.all([
      signatureUrl(admin, c.signature_url ?? c.technician_signature), signatureUrl(admin, c.customer_signature_url ?? c.customer_signature),
      signed ? dossierDocument(admin, c) : Promise.resolve(null),
    ]);
    return {
      id: c.id,
      type: c.checklist_type ?? 'checkin',
      date: c.checklist_date ?? c.created_at,
      completed_at: c.created_at,
      overall_status: c.overall_status,
      technician_name: c.technician_name,
      customer_name: c.customer_name,
      general_notes: c.general_notes,
      has_technician_signature: !!(c.signature_url ?? c.technician_signature),
      has_customer_signature: !!(c.customer_signature_url ?? c.customer_signature),
      signatures: {
        technician: { name: c.technician_name, signed_at: techSignedAt, url: techUrl },
        customer: { name: c.customer_name, signed_at: custSignedAt, url: custUrl },
      },
      dossier,
      dossier_url: dossier?.file_url ?? null,
      item_summary: summary,
      summary,
      items,
      checklist_items: items,
      checklistItems: items,
      item_details: items,
    };
  }));

  const checkin = inspections.find((i) => (i.type ?? '').includes('checkin')) ?? null;
  const checkout = inspections.find((i) => (i.type ?? '').includes('checkout')) ?? null;
  return { inspections, checkin, checkout };
}
