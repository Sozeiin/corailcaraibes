import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ClipboardCheck, X } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';
import { GUADELOUPE_BASE_ID } from '@/lib/interventionPartRules';
import { formatDateSafe } from '@/lib/dateUtils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';

export function PendingPartsApproval({ onValidated }: { onValidated?: () => void }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const cache = useQueryClient();
  const [open, setOpen] = useState(false);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const canReview = user?.role === 'direction' || (user?.baseId === GUADELOUPE_BASE_ID && ['chef_base', 'administratif'].includes(user?.role || ''));
  const query = useQuery({
    queryKey: ['pending-intervention-parts', user?.id, user?.baseId],
    enabled: !!user?.id && canReview && (user.role === 'direction' || !!user.baseId),
    queryFn: async () => {
      const { data, error } = await supabase.from('intervention_parts').select('*, stock_items(name,quantity), interventions!inner(id,title,base_id,boats(name))')
        .eq('approval_status', 'pending').eq('interventions.base_id', GUADELOUPE_BASE_ID).order('used_at');
      if (error) throw error;
      return data;
    },
  });
  if (!canReview) return null;
  const parts = query.data || [];
  const groups = Array.from(new Set(parts.map(p => p.intervention_id))).map(id => ({ id, parts: parts.filter(p => p.intervention_id === id) }));
  const act = async (items: typeof parts, reject = false) => {
    if (items.some(p => !Number.isInteger(quantities[p.id] ?? p.quantity) || (quantities[p.id] ?? p.quantity) < 1)) {
      toast({ title: 'Quantité invalide', variant: 'destructive' }); return;
    }
    if (reject && items.some(p => !reasons[p.id]?.trim())) {
      toast({ title: 'Indiquez le motif du refus', variant: 'destructive' }); return;
    }
    const insufficient = items.filter(p => p.stock_items && (quantities[p.id] ?? p.quantity) > p.stock_items.quantity);
    if (!reject && insufficient.length && !window.confirm('Le stock est insuffisant pour certaines pièces. Valider quand même cette sortie ?')) return;
    setBusy(true);
    try {
      const { error } = await supabase.rpc('review_intervention_parts', {
        p_decisions: items.map(p => ({ id: p.id, quantity: quantities[p.id] ?? p.quantity, reject, reason: reasons[p.id] || '' })),
      });
      if (error) throw error;
      await cache.invalidateQueries();
      onValidated?.();
      toast({ title: reject ? 'Sortie refusée' : 'Sortie validée — stock mis à jour' });
    } catch (error) {
      toast({ title: 'Opération non effectuée', description: error instanceof Error ? error.message : String((error as { message?: string }).message || error), variant: 'destructive' });
    } finally { setBusy(false); }
  };
  return <>
    <Button variant="outline" onClick={() => { setOpen(true); void query.refetch(); }} className="gap-2">
      <ClipboardCheck className="h-4 w-4" /> Sorties de pièces à valider <Badge variant="secondary">{parts.length}</Badge>
    </Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="w-[95vw] max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Sorties de pièces à valider — Guadeloupe</DialogTitle><DialogDescription>{parts.length} pièce(s) en attente</DialogDescription></DialogHeader>
        {query.isLoading && <p>Chargement…</p>}
        {query.isError && <div className="text-destructive"><p>Impossible de charger les demandes.</p><Button variant="outline" onClick={() => void query.refetch()}>Réessayer</Button></div>}
        {!query.isLoading && !query.isError && !parts.length && <p className="text-muted-foreground">Aucune sortie en attente.</p>}
        {groups.map(group => <section key={group.id} className="border-t pt-4 space-y-3">
          <div className="flex flex-wrap justify-between gap-2 items-start"><div><h3 className="font-semibold break-words">{group.parts[0]?.interventions?.title}</h3><p className="text-sm text-muted-foreground">{group.parts[0]?.interventions?.boats?.name || 'Sans bateau'}</p></div>
            <Button disabled={busy} onClick={() => void act(group.parts)} className="gap-2"><Check className="h-4 w-4" /> Valider l'intervention</Button></div>
          {group.parts.map(part => <div key={part.id} className="border rounded-md p-3 space-y-3">
            <div><h4 className="font-medium break-words">{part.part_name}</h4><p className="text-sm text-muted-foreground">{part.requested_by_name || 'Technicien'} · {formatDateSafe(part.used_at, user?.timezone)} · Stock : {part.stock_items?.quantity ?? 'Hors stock'}</p>{part.notes && <p className="text-sm break-words">{part.notes}</p>}</div>
            <div className="flex flex-wrap gap-3 items-end"><div className="w-24"><Label htmlFor={`qty-${part.id}`}>Quantité</Label><Input id={`qty-${part.id}`} type="number" min={1} step={1} disabled={busy} value={quantities[part.id] ?? part.quantity} onChange={e => setQuantities(q => ({ ...q, [part.id]: Number(e.target.value) }))} /></div>
              <Button disabled={busy} onClick={() => void act([part])} className="gap-2"><Check className="h-4 w-4" /> Valider</Button>
              <div className="flex-1 min-w-40"><Label htmlFor={`reason-${part.id}`}>Motif du refus</Label><Input id={`reason-${part.id}`} disabled={busy} value={reasons[part.id] || ''} onChange={e => setReasons(r => ({ ...r, [part.id]: e.target.value }))} /></div>
              <Button variant="outline" disabled={busy} onClick={() => void act([part], true)} className="gap-2"><X className="h-4 w-4" /> Refuser</Button></div>
          </div>)}
        </section>)}
      </DialogContent>
    </Dialog>
  </>;
}