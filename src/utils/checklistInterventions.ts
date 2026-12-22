// Règle métier : les ordres de maintenance automatiques ne sont créés qu'à la validation d'un check-out.
// Au check-in, les points « Problème » restent dans la fiche (état des lieux) sans créer d'intervention.
export interface ChecklistProblemCandidate {
  status: string;
}

export function getInterventionProblemItems<T extends ChecklistProblemCandidate>(
  type: 'checkin' | 'checkout',
  items: T[],
): T[] {
  if (type !== 'checkout') return [];
  return items.filter(item => item.status === 'needs_repair');
}
