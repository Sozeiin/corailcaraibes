export const STOCK_LABELS_PER_A4_PAGE = 8;

export interface StockLabel {
  id: string;
  name: string;
  barcode: string;
  reference?: string;
  supplierReference?: string;
}

export type StockLabelQuantities = Record<string, number>;

export function createDefaultLabelQuantities(labels: StockLabel[]): StockLabelQuantities {
  return Object.fromEntries(labels.map((label) => [label.id, 1]));
}

export function normalizeLabelQuantity(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(1, Math.floor(value));
}

export function expandStockLabels(
  labels: StockLabel[],
  quantities: StockLabelQuantities,
): StockLabel[] {
  return labels.flatMap((label) => {
    const quantity = normalizeLabelQuantity(quantities[label.id] ?? 1);
    return Array.from({ length: quantity }, () => label);
  });
}

export function paginateStockLabels(labels: StockLabel[]): StockLabel[][] {
  const pages: StockLabel[][] = [];
  for (let index = 0; index < labels.length; index += STOCK_LABELS_PER_A4_PAGE) {
    pages.push(labels.slice(index, index + STOCK_LABELS_PER_A4_PAGE));
  }
  return pages;
}
