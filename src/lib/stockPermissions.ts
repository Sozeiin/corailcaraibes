export function canManageStockArticles(role?: string) {
  return role === 'direction';
}