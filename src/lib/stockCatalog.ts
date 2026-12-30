export interface CatalogLevelLike {
  id: string;
  baseId: string;
  barcode?: string;
  supplierReference?: string;
  quantity: number;
  minThreshold: number;
  location?: string;
}

export interface CatalogProductLike {
  productId: string;
  name: string;
  reference: string;
  category: string;
  unit: string;
  barcode?: string;
  supplierReference?: string;
  photoUrl?: string;
  levels: CatalogLevelLike[];
}

export interface ScannerCatalogItem {
  id: string;
  productId: string;
  stockItemId: string | null;
  name: string;
  reference: string;
  barcode: string;
  catalogBarcode: string;
  supplierReference: string;
  category: string;
  quantity: number;
  minThreshold: number;
  unit: string;
  location: string;
  baseId: string;
  baseName: string;
  photoUrl: string;
  lastUpdated: string;
}

/** One scanner entry per catalog article, with the quantity of the active base only (0 when not stocked there). */
export function buildScannerCatalog(products: CatalogProductLike[], baseId: string, baseName = ''): ScannerCatalogItem[] {
  return products.map((product) => {
    const level = product.levels.find((candidate) => candidate.baseId === baseId);
    return {
      id: level?.id || `catalog:${product.productId}`,
      productId: product.productId,
      stockItemId: level?.id || null,
      name: product.name,
      reference: product.reference || '',
      barcode: level?.barcode || product.barcode || '',
      catalogBarcode: product.barcode || '',
      supplierReference: level?.supplierReference || product.supplierReference || '',
      category: product.category || '',
      quantity: level?.quantity || 0,
      minThreshold: level?.minThreshold || 0,
      unit: product.unit || '',
      location: level?.location || '',
      baseId,
      baseName,
      photoUrl: product.photoUrl || '',
      lastUpdated: new Date().toISOString(),
    };
  });
}
