export interface CodeMatchable {
  name: string;
  reference?: string | null;
  barcode?: string | null;
}

/** Codes printed on labels can contain spaces, slashes or accents. */
export function isAcceptableScanCode(code: string): boolean {
  if (!code || typeof code !== 'string') return false;
  const c = code.trim();
  if (c.length < 2 || c.length > 80) return false;
  if (/[\u0000-\u001f]/.test(c)) return false;
  return !/^0+$/.test(c);
}

/** Exact barcode, then exact reference, then partial reference, then partial name. */
export function findStockItemByCode<T extends CodeMatchable>(items: T[], code: string): T | undefined {
  const c = code.trim().toLowerCase();
  if (!c) return undefined;
  const eq = (v?: string | null) => !!v && v.trim().toLowerCase() === c;
  return (
    items.find((i) => eq(i.barcode)) ||
    items.find((i) => eq(i.reference)) ||
    (c.length >= 3 ? items.find((i) => !!i.reference && i.reference.toLowerCase().includes(c)) : undefined) ||
    (c.length >= 3 ? items.find((i) => i.name.toLowerCase().includes(c)) : undefined)
  );
}
