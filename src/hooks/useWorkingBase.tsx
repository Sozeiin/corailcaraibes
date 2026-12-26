import { useEffect, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { isAllBasesRole } from '@/lib/baseScope';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

// La Direction n'a pas de base de rattachement. Sur les écrans organisés par base
// (planning, création d'une demande…), elle choisit la base sur laquelle elle travaille.
const STORAGE_KEY = 'corail.direction.workingBaseId';
const listeners = new Set<() => void>();

const readStored = (): string => {
  try {
    return localStorage.getItem(STORAGE_KEY) || '';
  } catch {
    return '';
  }
};

const writeStored = (id: string) => {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {
    /* stockage indisponible : le choix reste valable pour la session */
  }
  memory = id;
  listeners.forEach((l) => l());
};

let memory = readStored();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export interface WorkingBaseOption {
  id: string;
  name: string;
  boatCount: number;
}

export function useWorkingBase() {
  const { user } = useAuth();
  const canChoose = isAllBasesRole(user?.role);
  const stored = useSyncExternalStore(subscribe, () => memory, () => '');

  const { data: bases = [] } = useQuery({
    queryKey: ['working-base-options'],
    queryFn: async (): Promise<WorkingBaseOption[]> => {
      const [basesRes, boatsRes] = await Promise.all([
        supabase.from('bases').select('id, name').order('name'),
        supabase.from('boats').select('base_id'),
      ]);
      if (basesRes.error) throw basesRes.error;
      const counts = new Map<string, number>();
      (boatsRes.data || []).forEach((b: any) => counts.set(b.base_id, (counts.get(b.base_id) || 0) + 1));
      return (basesRes.data || []).map((b: any) => ({ id: b.id, name: b.name, boatCount: counts.get(b.id) || 0 }));
    },
    enabled: canChoose,
    staleTime: 5 * 60 * 1000,
  });

  // Par défaut : la première base qui a des bateaux
  const fallback = bases.find((b) => b.boatCount > 0)?.id || bases[0]?.id || '';
  const storedIsValid = !!stored && (bases.length === 0 || bases.some((b) => b.id === stored));
  const chosen = storedIsValid ? stored : fallback;

  useEffect(() => {
    if (canChoose && chosen && chosen !== stored) writeStored(chosen);
  }, [canChoose, chosen, stored]);

  return {
    /** Base de travail : celle du compte, ou celle choisie par la Direction. */
    baseId: canChoose ? chosen : user?.baseId || '',
    canChoose,
    bases,
    setBaseId: writeStored,
  };
}

/** Sélecteur de base de travail, affiché uniquement pour la Direction. */
export function WorkingBaseSelect({ label = 'Base affichée', className }: { label?: string; className?: string }) {
  const { baseId, canChoose, bases, setBaseId } = useWorkingBase();
  if (!canChoose) return null;
  return (
    <div className={`flex items-center gap-2 ${className || ''}`}>
      <span className="text-sm text-muted-foreground whitespace-nowrap">{label}</span>
      <Select value={baseId} onValueChange={setBaseId}>
        <SelectTrigger className="h-9 w-[200px]" aria-label={label}>
          <SelectValue placeholder="Choisir une base" />
        </SelectTrigger>
        <SelectContent>
          {bases.map((base) => (
            <SelectItem key={base.id} value={base.id}>
              {base.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
