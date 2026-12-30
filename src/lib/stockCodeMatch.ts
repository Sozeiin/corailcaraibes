export interface CodeMatchable {
  name: string;
  reference?: string | null;
  barcode?: string | null;
  /** Barcode of the shared catalog article, when it differs from the base's own. */
  catalogBarcode?: string | null;
  supplierReference?: string | null;
}

export type CodeMatchReason = 'barcode' | 'catalog_barcode' | 'reference' | 'supplier_reference' | 'partial';

export const CODE_MATCH_REASON_LABELS: Record<CodeMatchReason, string> = {
  barcode: 'Code-barres',
  catalog_barcode: 'Code-barres du catalogue',
  reference: 'Référence interne',
  supplier_reference: 'Référence fournisseur',
  partial: 'Correspondance partielle',
};

export interface CodeMatchCandidate<T> {
  item: T;
  reason: CodeMatchReason;
}

export interface CodeMatchResult<T> {
  /** unique: one article carries exactly this code. ambiguous: the user must choose. none: unknown code. */
  status: 'unique' | 'ambiguous' | 'none';
  /** True when the candidates carry exactly the scanned code (several articles share it). */
  exact: boolean;
  candidates: CodeMatchCandidate<T>[];
}

const MAX_CANDIDATES = 20;
const norm = (value?: string | null) => (value || '').trim().toLowerCase();
const strip = (value: string) => value.replace(/[^a-z0-9]/g, '');

/** Codes printed on labels can contain spaces, slashes or accents. */
export function isAcceptableScanCode(code: string): boolean {
  if (!code || typeof code !== 'string') return false;
  const c = code.trim();
  if (c.length < 2 || c.length > 80) return false;
  if (/[\u0000-\u001f]/.test(c)) return false;
  return !/^0+$/.test(c);
}

function exactReason(item: CodeMatchable, code: string): CodeMatchReason | null {
  if (norm(item.barcode) === code) return 'barcode';
  if (norm(item.catalogBarcode) === code) return 'catalog_barcode';
  if (norm(item.reference) === code) return 'reference';
  if (norm(item.supplierReference) === code) return 'supplier_reference';
  return null;
}

function isPartialMatch(item: CodeMatchable, code: string): boolean {
  if (code.length < 3) return false;
  const codes = [item.barcode, item.catalogBarcode, item.reference, item.supplierReference].map(norm).filter(Boolean);
  if (codes.some((value) => value.includes(code))) return true;
  if (norm(item.name).includes(code)) return true;
  const bare = strip(code);
  if (bare.length < 5) return false;
  return codes.some((value) => {
    const other = strip(value);
    return other.length >= 5 && (other.includes(bare) || bare.includes(other));
  });
}

/**
 * An article is selected automatically only when it is the single one carrying exactly the scanned code
 * (barcode, catalog barcode, internal reference or supplier reference). Shared codes and partial matches
 * are returned as candidates for the user to choose from, never picked silently.
 */
export function matchStockItemsByCode<T extends CodeMatchable>(items: T[], rawCode: string): CodeMatchResult<T> {
  const code = norm(rawCode);
  if (!code) return { status: 'none', exact: false, candidates: [] };

  const exact: CodeMatchCandidate<T>[] = [];
  for (const item of items) {
    const reason = exactReason(item, code);
    if (reason) exact.push({ item, reason });
  }
  if (exact.length === 1) return { status: 'unique', exact: true, candidates: exact };
  if (exact.length > 1) return { status: 'ambiguous', exact: true, candidates: exact.slice(0, MAX_CANDIDATES) };

  const partial = items
    .filter((item) => isPartialMatch(item, code))
    .slice(0, MAX_CANDIDATES)
    .map((item) => ({ item, reason: 'partial' as const }));
  return { status: partial.length ? 'ambiguous' : 'none', exact: false, candidates: partial };
}

/** PostgREST `ilike` treats % and _ as wildcards; escape them to compare a scanned code exactly. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}
