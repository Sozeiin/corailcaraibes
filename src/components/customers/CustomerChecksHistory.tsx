import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { ChecklistDetailsModal } from '@/components/boats/ChecklistDetailsModal';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Anchor, Calendar, ClipboardCheck, Eye, User } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { toDateOnlyString, formatDateSafe, getLocalDateString, parseDateOnly } from '@/lib/dateUtils';

interface Props { customerId: string }

type Stay = { key: string; boat_id: string; start?: string; end?: string; rental_id?: string; form?: any; boat?: any };
type Row = {
  id: string; kind: 'checkin' | 'checkout'; state: 'done' | 'pending' | 'late';
  boat?: any; start?: string; end?: string; when?: string; technician?: string; overall?: string;
};

const day = (d?: string | null) => (d ? d.slice(0, 10) : undefined);
const shift = (d: string, days: number) => {
  const x = new Date(d + 'T12:00:00');
  x.setDate(x.getDate() + days);
  return toDateOnlyString(x)!;
};
const inWindow = (d: string | undefined, s: Stay) =>
  !!d && !!s.start && d >= shift(s.start, -3) && d <= shift(s.end || s.start, 7);

const statusLabel: Record<string, string> = { ok: 'Conforme', needs_attention: 'À surveiller', major_issues: 'Problèmes majeurs' };
const SEL = 'id, checklist_type, checklist_date, signature_date, customer_signature_date, created_at, technician_name, overall_status, rental_id, boat_id, customer_name, boats(name, model)';

async function loadChecks(customerId: string): Promise<Row[]> {
  const db = supabase as any;
  const { data: customer } = await db.from('customers').select('first_name, last_name').eq('id', customerId).maybeSingle();
  const fullName = customer ? `${customer.first_name || ''} ${customer.last_name || ''}`.trim() : '';
  const namePattern = fullName ? `%${fullName.split(/\s+/).join('%')}%` : null;

  const { data: forms = [] } = await db.from('administrative_checkin_forms')
    .select('id, boat_id, planned_start_date, planned_end_date, status, boats!administrative_checkin_forms_boat_id_fkey(name, model)')
    .eq('customer_id', customerId);
  const formIds = (forms || []).map((f: any) => f.id);

  const rentalSel = 'id, boat_id, start_date, end_date, status, marevo_checkin_form_id, boats(name, model)';
  const [byId, byForm, byName] = await Promise.all([
    db.from('boat_rentals').select(rentalSel).eq('customer_id', customerId),
    formIds.length ? db.from('boat_rentals').select(rentalSel).in('marevo_checkin_form_id', formIds) : { data: [] },
    namePattern ? db.from('boat_rentals').select(rentalSel).ilike('customer_name', namePattern) : { data: [] },
  ]);
  const rentals = new Map<string, any>();
  [...(byId.data || []), ...(byForm.data || []), ...(byName.data || [])].forEach((r: any) => rentals.set(r.id, r));

  // Séjours : une location, éventuellement rattachée à sa fiche administrative
  const stays: Stay[] = [];
  const usedForms = new Set<string>();
  for (const r of rentals.values()) {
    const form = (forms || []).find((f: any) => f.id === r.marevo_checkin_form_id)
      || (forms || []).find((f: any) => !usedForms.has(f.id) && f.boat_id === r.boat_id
        && inWindow(day(r.start_date), { key: '', boat_id: f.boat_id, start: day(f.planned_start_date), end: day(f.planned_end_date) }));
    if (form) usedForms.add(form.id);
    stays.push({
      key: r.id, boat_id: r.boat_id, rental_id: r.id, form, boat: r.boats || form?.boats,
      start: day(r.start_date) || day(form?.planned_start_date),
      end: [day(r.end_date), day(form?.planned_end_date)].filter(Boolean).sort().pop(),
    });
  }
  for (const f of forms || []) {
    if (usedForms.has(f.id)) continue;
    stays.push({ key: f.id, boat_id: f.boat_id, form: f, boat: f.boats, start: day(f.planned_start_date), end: day(f.planned_end_date) });
  }

  const rentalIds = [...rentals.keys()];
  const boatIds = [...new Set(stays.map(s => s.boat_id).filter(Boolean))];
  const [linked, named, orphan] = await Promise.all([
    rentalIds.length ? db.from('boat_checklists').select(SEL).in('rental_id', rentalIds) : { data: [] },
    namePattern ? db.from('boat_checklists').select(SEL).ilike('customer_name', namePattern) : { data: [] },
    boatIds.length ? db.from('boat_checklists').select(SEL).is('rental_id', null).in('boat_id', boatIds) : { data: [] },
  ]);

  const checks = new Map<string, any>();
  const attach = (c: any, stay?: Stay) => {
    if (!['checkin', 'checkout'].includes(c.checklist_type) || checks.has(c.id)) return;
    checks.set(c.id, { ...c, stay });
  };
  (linked.data || []).forEach((c: any) => attach(c, stays.find(s => s.rental_id === c.rental_id)));
  (named.data || []).forEach((c: any) => attach(c, stays.find(s => s.rental_id && s.rental_id === c.rental_id)
    || stays.find(s => s.boat_id === c.boat_id && inWindow(day(c.checklist_date || c.created_at), s))));
  (orphan.data || []).forEach((c: any) => {
    const s = stays.find(st => st.boat_id === c.boat_id && inWindow(day(c.checklist_date || c.created_at), st));
    // Un check-out orphelin n'appartient au client que si le nom correspond ou s'il n'y a pas de nom
    if (s && (!c.customer_name || !namePattern || c.customer_name.toLowerCase().includes((customer?.last_name || '').toLowerCase()))) attach(c, s);
  });

  const today = getLocalDateString();
  const rows: Row[] = [...checks.values()].map((c: any) => ({
    id: c.id, kind: c.checklist_type, state: 'done',
    boat: c.boats || c.stay?.boat, start: c.stay?.start, end: c.stay?.end,
    when: c.signature_date || c.customer_signature_date || c.created_at || c.checklist_date,
    technician: c.technician_name, overall: c.overall_status,
  }));

  // Checks attendus mais pas encore réalisés
  for (const s of stays) {
    const mine = [...checks.values()].filter((c: any) => c.stay?.key === s.key);
    const hasIn = mine.some((c: any) => c.checklist_type === 'checkin');
    const hasOut = mine.some((c: any) => c.checklist_type === 'checkout');
    const cancelled = s.form?.status === 'cancelled';
    if (!hasIn && !cancelled && (s.form?.status === 'ready' || !s.form)) {
      rows.push({ id: `${s.key}-in`, kind: 'checkin', state: s.start && s.start < today ? 'late' : 'pending', boat: s.boat, start: s.start, end: s.end });
    }
    if (hasIn && !hasOut && !cancelled) {
      rows.push({ id: `${s.key}-out`, kind: 'checkout', state: s.end && s.end < today ? 'late' : 'pending', boat: s.boat, start: s.start, end: s.end });
    }
  }

  return rows.sort((a, b) => (b.when || b.start || '').localeCompare(a.when || a.start || ''));
}

const stateBadge = {
  done: { label: 'Réalisé', className: 'bg-green-600' },
  pending: { label: 'En attente', className: 'bg-amber-500' },
  late: { label: 'En retard', className: 'bg-red-600' },
};

export function CustomerChecksHistory({ customerId }: Props) {
  const [openId, setOpenId] = useState<string | null>(null);
  const { data = [], isLoading, isError } = useQuery({
    queryKey: ['customer-checks', customerId],
    queryFn: () => loadChecks(customerId),
  });

  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2"><ClipboardCheck className="h-5 w-5" />Check-in / Check-out</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {isLoading && <div className="text-center text-muted-foreground">Chargement...</div>}
        {isError && <div className="text-center text-destructive">Impossible de charger les checks de ce client</div>}
        {!isLoading && !isError && data.length === 0 && <div className="text-center text-muted-foreground">Aucun check-in ou check-out enregistré</div>}
        {data.map((c) => (
          <div key={c.id} className="flex flex-col sm:flex-row sm:items-start gap-3 p-3 rounded-lg border">
            <div className="flex sm:flex-col gap-2">
              <Badge className={c.kind === 'checkin' ? 'bg-blue-600' : 'bg-orange-600'}>
                {c.kind === 'checkin' ? 'Check-in' : 'Check-out'}
              </Badge>
              <Badge className={stateBadge[c.state].className}>{stateBadge[c.state].label}</Badge>
            </div>
            <div className="flex-1 min-w-0 space-y-1 text-sm">
              <div className="flex items-center gap-2 font-medium"><Anchor className="h-4 w-4" />{c.boat?.name || '—'}
                {c.boat?.model && <span className="text-muted-foreground font-normal">· {c.boat.model}</span>}</div>
              <div className="flex items-center gap-2 text-muted-foreground"><Calendar className="h-4 w-4" />
                Séjour : {c.start ? formatDateSafe(c.start) : '—'} → {c.end ? formatDateSafe(c.end) : '—'}</div>
              <div>Date du check : <span className="font-medium">{c.when ? parseDateOnly(c.when).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : 'pas encore réalisé'}</span></div>
              {c.technician && <div className="flex items-center gap-2 text-muted-foreground"><User className="h-4 w-4" />{c.technician}</div>}
            </div>
            <div className="flex sm:flex-col items-start sm:items-end gap-2">
              {c.overall && <Badge variant="outline">{statusLabel[c.overall] || c.overall}</Badge>}
              {c.state === 'done' && (
                <Button size="sm" variant="outline" onClick={() => setOpenId(c.id)}>
                  <Eye className="h-4 w-4 mr-1" />Voir la fiche
                </Button>
              )}
            </div>
          </div>
        ))}
      </CardContent>
      {openId && <ChecklistDetailsModal checklistId={openId} isOpen={!!openId} onClose={() => setOpenId(null)} />}
    </Card>
  );
}
