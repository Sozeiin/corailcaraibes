import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Anchor, Calendar, ClipboardCheck, User } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { formatDateSafe } from '@/lib/dateUtils';

interface Props { customerId: string }

const shift = (d: string, days: number) => {
  const x = new Date(d.slice(0, 10) + 'T12:00:00');
  x.setDate(x.getDate() + days);
  return x.toISOString().slice(0, 10);
};

const statusLabel: Record<string, string> = { ok: 'Conforme', needs_attention: 'À surveiller', major_issues: 'Problèmes majeurs' };

export function CustomerChecksHistory({ customerId }: Props) {
  const { data = [], isLoading } = useQuery({
    queryKey: ['customer-checks', customerId],
    queryFn: async () => {
      const { data: forms } = await (supabase as any)
        .from('administrative_checkin_forms')
        .select('id, boat_id, rental_id, planned_start_date, planned_end_date, status')
        .eq('customer_id', customerId);
      if (!forms?.length) return [];
      const rentalIds = forms.map((f: any) => f.rental_id).filter(Boolean);
      const boatIds = [...new Set(forms.map((f: any) => f.boat_id).filter(Boolean))];
      const sel = 'id, checklist_type, checklist_date, signature_date, customer_signature_date, created_at, technician_name, overall_status, rental_id, boat_id, boats(name, model)';
      const [linked, orphan] = await Promise.all([
        rentalIds.length ? (supabase as any).from('boat_checklists').select(sel).in('rental_id', rentalIds) : { data: [] },
        boatIds.length ? (supabase as any).from('boat_checklists').select(sel).is('rental_id', null).in('boat_id', boatIds).in('checklist_type', ['checkin', 'checkout']) : { data: [] },
      ]);
      const out: any[] = [];
      const seen = new Set<string>();
      for (const f of forms) {
        const start = f.planned_start_date?.slice(0, 10);
        const end = f.planned_end_date?.slice(0, 10);
        const matches = [
          ...(linked.data || []).filter((c: any) => f.rental_id && c.rental_id === f.rental_id),
          ...(orphan.data || []).filter((c: any) => {
            if (c.boat_id !== f.boat_id || !start) return false;
            const d = (c.checklist_date || c.created_at || '').slice(0, 10);
            return d >= shift(start, -3) && d <= shift(end || start, 7);
          }),
        ];
        for (const c of matches) {
          if (seen.has(c.id) || !['checkin', 'checkout'].includes(c.checklist_type)) continue;
          seen.add(c.id);
          out.push({ ...c, start, end });
        }
      }
      return out.sort((a, b) => (b.signature_date || b.checklist_date || '').localeCompare(a.signature_date || a.checklist_date || ''));
    },
  });

  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2"><ClipboardCheck className="h-5 w-5" />Check-in / Check-out</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {isLoading && <div className="text-center text-muted-foreground">Chargement...</div>}
        {!isLoading && data.length === 0 && <div className="text-center text-muted-foreground">Aucun check-in ou check-out enregistré</div>}
        {data.map((c: any) => {
          const when = c.signature_date || c.customer_signature_date || c.checklist_date || c.created_at;
          return (
            <div key={c.id} className="flex flex-col sm:flex-row sm:items-start gap-3 p-3 rounded-lg border">
              <Badge className={c.checklist_type === 'checkin' ? 'bg-blue-600' : 'bg-orange-600'}>
                {c.checklist_type === 'checkin' ? 'Check-in' : 'Check-out'}
              </Badge>
              <div className="flex-1 min-w-0 space-y-1 text-sm">
                <div className="flex items-center gap-2 font-medium"><Anchor className="h-4 w-4" />{c.boats?.name || '—'}
                  {c.boats?.model && <span className="text-muted-foreground font-normal">· {c.boats.model}</span>}</div>
                <div className="flex items-center gap-2 text-muted-foreground"><Calendar className="h-4 w-4" />
                  Séjour : {c.start ? formatDateSafe(c.start) : '—'} → {c.end ? formatDateSafe(c.end) : '—'}</div>
                <div>Date du check : <span className="font-medium">{when ? new Date(when).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—'}</span></div>
                {c.technician_name && <div className="flex items-center gap-2 text-muted-foreground"><User className="h-4 w-4" />{c.technician_name}</div>}
              </div>
              {c.overall_status && <Badge variant="outline">{statusLabel[c.overall_status] || c.overall_status}</Badge>}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
