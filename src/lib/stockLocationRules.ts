import type { StockItem } from '../types';

export function buildStockLocation(item: StockItem, productId: string, baseId: string, quantity: number, location: string) {
  if (!productId || !baseId) throw new Error('Fiche produit et base requises.');
  if (!Number.isInteger(quantity) || quantity < 0) throw new Error('Quantité invalide.');
  return {
    product_id: productId,
    name: item.name,
    reference: item.reference,
    brand: item.brand,
    photo_url: item.photoUrl || null,
    supplier_reference: item.supplierReference,
    category: item.category,
    unit: item.unit,
    min_threshold: item.minThreshold,
    base_id: baseId,
    quantity,
    location,
  };
}