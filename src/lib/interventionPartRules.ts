export const GUADELOUPE_BASE_ID = '550e8400-e29b-41d4-a716-446655440002';

export function canEditInterventionPart(part: { id?: string; approvalManaged?: boolean; approvalStatus?: string; requestedBy?: string }, userId?: string, reviewer = false) {
  if (!part.id || !part.approvalManaged) return true;
  return part.approvalStatus === 'pending' && (reviewer || part.requestedBy === userId);
}

export function availablePartQuantity(stock: number, reservations: { quantity: number; status: string; intervention_part_id?: string | null }[], ownPartIds: string[] = []) {
  return stock - reservations.filter(r => r.status === 'active' && !ownPartIds.includes(r.intervention_part_id || '')).reduce((sum, r) => sum + r.quantity, 0);
}