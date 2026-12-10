/** Editing or deleting a catalog article stays reserved to Direction. */
export function canManageStockArticles(role?: string) {
  return role === 'direction';
}

/** Roles whose stock changes are not limited to their own base. */
export function canWriteAnyStockBase(role?: string) {
  return role === 'direction' || role === 'administratif';
}

