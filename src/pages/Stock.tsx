import React, { useState, useEffect, useMemo } from 'react';
import { useOfflineData } from '@/lib/hooks/useOfflineData';
import { Plus, Search, FileSpreadsheet, Download, ClipboardList, ShoppingCart, Merge, Printer } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { canManageStockArticles } from '@/lib/stockPermissions';
import { useCanCreateCatalogArticle } from '@/hooks/useCanCreateCatalogArticle';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { StockTable } from '@/components/stock/StockTable';
import { StockDialog } from '@/components/stock/StockDialog';
import { StockFilters } from '@/components/stock/StockFilters';
import { StockImportDialog } from '@/components/stock/StockImportDialog';
import { StockDuplicateDialog, CatalogArticleRef } from '@/components/stock/StockDuplicateDialog';
import { PendingPartsApproval } from '@/components/maintenance/PendingPartsApproval';
import { StockInventoryDialog } from '@/components/stock/StockInventoryDialog';

import { StockItemDetailsDialog } from '@/components/stock/StockItemDetailsDialog';
import { QuickSupplyRequestDialog } from '@/components/stock/QuickSupplyRequestDialog';
import { StockProductTable } from '@/components/stock/StockProductTable';
import { StockProductDetailsDialog } from '@/components/stock/StockProductDetailsDialog';
import { StockMergeProductsDialog } from '@/components/stock/StockMergeProductsDialog';
import { StockLabelsPrintDialog } from '@/components/stock/StockLabelsPrintDialog';
import { StockLabel } from '@/lib/stockLabels';
import { useStockProducts, isGlobalStockRole, StockProduct, StockProductLevel } from '@/hooks/useStockProducts';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { useToast } from '@/hooks/use-toast';
import { useDeleteStockItem, useDeleteStockProduct, useUpdateStockQuantity } from '@/hooks/useStockMutations';
import { useRealtimeStockUpdates } from '@/hooks/useRealtimeUpdates';
import { downloadStockTemplate } from '@/utils/stockTemplate';
import { exportInventoryToExcel } from '@/utils/inventoryExcelExport';


import { StockItem } from '@/types';
import { MobileTable, ResponsiveBadge } from '@/components/ui/mobile-table';
import { useIsMobile } from '@/hooks/use-mobile';
import { useLocation, useNavigate } from 'react-router-dom';

const getProductLabelId = (productId: string) => `product:${productId}`;
const getItemLabelId = (itemId: string) => `item:${itemId}`;

function createProductLabel(product: StockProduct, selectedBase: string): StockLabel {
  const level = product.levels.find((candidate) => candidate.baseId === selectedBase) || product.levels[0];
  return {
    id: getProductLabelId(product.productId),
    name: product.name,
    barcode: product.barcode || level?.barcode || product.reference || level?.reference || '',
    reference: product.reference || level?.reference || '',
    supplierReference: level?.supplierReference || '',
  };
}

function createItemLabel(item: StockItem): StockLabel {
  return {
    id: getItemLabelId(item.id),
    name: item.name,
    barcode: item.barcode || item.reference || '',
    reference: item.reference,
    supplierReference: item.supplierReference,
  };
}

export default function Stock() {
  const { user } = useAuth();
  const canEditArticles = canManageStockArticles(user?.role);
  const canCreateArticles = useCanCreateCatalogArticle();
  const [stockView, setStockView] = useState<'local' | 'catalog'>('local');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedBase, setSelectedBase] = useState('all');
  const [showLowStock, setShowLowStock] = useState(false);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [isImportDialogOpen, setIsImportDialogOpen] = useState(false);
  const [isInventoryDialogOpen, setIsInventoryDialogOpen] = useState(false);
  const [isDuplicateDialogOpen, setIsDuplicateDialogOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<StockItem | null>(null);
  const [duplicatingItem, setDuplicatingItem] = useState<CatalogArticleRef | null>(null);
  const [detailsItem, setDetailsItem] = useState<StockItem | null>(null);
  const [isDetailsDialogOpen, setIsDetailsDialogOpen] = useState(false);
  const [detailsProduct, setDetailsProduct] = useState<StockProduct | null>(null);
  const [isProductDetailsOpen, setIsProductDetailsOpen] = useState(false);
  const [isMergeDialogOpen, setIsMergeDialogOpen] = useState(false);
  const [deleteItem, setDeleteItem] = useState<StockItem | null>(null);
  const [deleteProduct, setDeleteProduct] = useState<StockProduct | null>(null);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [purchaseItem, setPurchaseItem] = useState<StockItem | null>(null);
  const [isPurchaseDialogOpen, setIsPurchaseDialogOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [selectedLabels, setSelectedLabels] = useState<StockLabel[]>([]);
  const [isLabelsDialogOpen, setIsLabelsDialogOpen] = useState(false);

  const { toast } = useToast();
  const isMobile = useIsMobile();
  const location = useLocation();
  const navigate = useNavigate();

  // Direction et administratif voient tous les emplacements ; chef de base et
  // technicien sont restreints à leur propre base.
  const isGlobalRole = isGlobalStockRole(user?.role);
  const baseId = isGlobalRole ? undefined : user?.baseId;


  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('create') === '1') {
      setEditingItem(null);
      if (canCreateArticles) setIsDialogOpen(true);
      navigate('/stock', { replace: true });
    }
  }, [location.search, navigate, canCreateArticles]);

  // Get bases for filter first
  const { data: bases = [] } = useOfflineData<any>({ table: 'bases' });

  const {
    data: rawStockItems = [],
    loading: isLoading,
    update: updateItem,
    refetch: refetchStock
  } = useOfflineData<any>({ table: 'stock_items', baseId, dependencies: [user?.role, user?.baseId] });

  // Vue agrégée par fiche produit (multi-emplacements) pour direction / administratif
  const { data: stockProducts = [], isLoading: isLoadingProducts } = useStockProducts();


  // Use mutations and realtime updates
  const deleteStockMutation = useDeleteStockItem();
  const deleteProductMutation = useDeleteStockProduct();
  const updateQuantityMutation = useUpdateStockQuantity();
  useRealtimeStockUpdates();

  const stockItems: StockItem[] = rawStockItems.map((item: any) => {
    // Trouver le nom de la base correspondante
    const base = bases.find(b => b.id === item.base_id);
    const baseName = base?.name || '';
    
    return {
      id: item.id,
      productId: item.product_id || undefined,
      name: item.name,
      reference: item.reference || '',
      barcode: item.barcode || '',
      brand: item.brand || '',
      supplierReference: item.supplier_reference || '',
      category: item.category || '',
      quantity: item.quantity || 0,
      minThreshold: item.min_threshold || 0,
      unit: item.unit || '',
      location: item.location || '',
      baseId: item.base_id || '',
      baseName,
      photoUrl: item.photo_url || '',
      lastUpdated: item.last_updated || new Date().toISOString(),
      lastPurchaseDate: item.last_purchase_date || null,
      lastPurchaseCost: item.last_purchase_cost != null ? Number(item.last_purchase_cost) : null,
      lastSupplierId: item.last_supplier_id || null

    };
  });

  // Get unique categories for filter
  const categories = Array.from(new Set(stockItems.filter(item => item.category).map(item => item.category)));

  // Calculate low stock items
  const lowStockItems = stockItems.filter(item => item.quantity <= item.minThreshold);

  // Filter stock items based on search, category, base, and low stock
  const filteredItems = stockItems.filter(item => {
    const matchesSearch = searchTerm === '' ||
      item.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      item.reference.toLowerCase().includes(searchTerm.toLowerCase()) ||
      item.category.toLowerCase().includes(searchTerm.toLowerCase()) ||
      item.brand?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      item.supplierReference?.toLowerCase().includes(searchTerm.toLowerCase());
    
    const matchesCategory = selectedCategory === 'all' || item.category === selectedCategory;
    const matchesBase = selectedBase === 'all' || item.baseId === selectedBase;
    const matchesLowStock = !showLowStock || item.quantity <= item.minThreshold;
    
    return matchesSearch && matchesCategory && matchesBase && matchesLowStock;
  });

  // Vue produit : filtres appliqués sur la fiche et ses emplacements
  const filteredProducts = useMemo(() => {
    const term = searchTerm.toLowerCase();
    return stockProducts
      .filter((product) => {
        const matchesSearch = term === '' ||
          product.name.toLowerCase().includes(term) ||
          product.reference.toLowerCase().includes(term) ||
          product.category.toLowerCase().includes(term) ||
          product.brand?.toLowerCase().includes(term) ||
          product.levels.some((l) => l.supplierReference?.toLowerCase().includes(term));
        const matchesCategory = selectedCategory === 'all' || product.category === selectedCategory;
        const matchesBase = !isGlobalRole || selectedBase === 'all' || product.levels.some((l) => l.baseId === selectedBase);
        const relevantLevels = selectedBase === 'all'
          ? product.levels
          : product.levels.filter((l) => l.baseId === selectedBase);
        const matchesLowStock = !showLowStock ||
          relevantLevels.some((l) => l.quantity <= l.minThreshold);
        return matchesSearch && matchesCategory && matchesBase && matchesLowStock;
      })
      .map((product) => {
        if (!isGlobalRole || selectedBase === 'all') return product;
        const levels = product.levels.filter((l) => l.baseId === selectedBase);
        return {
          ...product,
          levels,
          totalQuantity: levels.reduce((sum, l) => sum + l.quantity, 0),
          totalThreshold: levels.reduce((sum, l) => sum + l.minThreshold, 0),
        };
      });

  }, [stockProducts, searchTerm, selectedCategory, selectedBase, showLowStock, isGlobalRole]);

  const getStockStatus = (item: StockItem) => {
    if (item.quantity === 0) {
      return { label: 'Rupture', variant: 'destructive' as const, icon: '✗' };
    } else if (item.quantity <= item.minThreshold) {
      return { label: 'Stock faible', variant: 'secondary' as const, icon: '⚠' };
    } else {
      return { label: 'En stock', variant: 'default' as const, icon: '✓' };
    }
  };

  const selectedLabelIds = selectedLabels.map((label) => label.id);

  const toggleLabel = (label: StockLabel) => {
    if (selectedLabelIds.includes(label.id)) {
      setSelectedLabels((current) => current.filter((candidate) => candidate.id !== label.id));
      return;
    }
    if (!label.barcode) {
      toast({
        title: 'Étiquette indisponible',
        description: `« ${label.name} » n’a ni code-barres ni référence interne.`,
        variant: 'destructive',
      });
      return;
    }
    setSelectedLabels((current) => [...current, label]);
  };

  const toggleAllLabels = (labels: StockLabel[]) => {
    const visibleIds = labels.map((label) => label.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedLabelIds.includes(id));
    if (allSelected) {
      setSelectedLabels((current) => current.filter((label) => !visibleIds.includes(label.id)));
      return;
    }

    const printableLabels = labels.filter((label) => label.barcode);
    const skippedCount = labels.length - printableLabels.length;
    setSelectedLabels((current) => [
      ...current,
      ...printableLabels.filter((label) => !current.some((candidate) => candidate.id === label.id)),
    ]);
    if (skippedCount > 0) {
      toast({
        title: 'Certaines références ont été ignorées',
        description: `${skippedCount} article(s) sans code-barres ni référence interne.`,
        variant: 'destructive',
      });
    }
  };

  const allFilteredItemsSelected = filteredItems.length > 0 && filteredItems.every(
    (item) => selectedLabelIds.includes(getItemLabelId(item.id)),
  );

  const mobileColumns = [
    {
      key: 'name',
      label: 'Article',
      render: (_: any, item: StockItem) => (
        <div className="flex items-center gap-2">
          <Checkbox
            aria-label={`Sélectionner ${item.name}`}
            checked={selectedLabelIds.includes(getItemLabelId(item.id))}
            onClick={(event) => event.stopPropagation()}
            onCheckedChange={() => toggleLabel(createItemLabel(item))}
          />
          <span>{item.name}</span>
        </div>
      ),
    },
    { key: 'reference', label: 'Réf' },
    { key: 'quantity', label: 'Qté' },
    {
      key: 'status',
      label: 'Statut',
      render: (_: any, item: StockItem) => {
        const status = getStockStatus(item);
        return <ResponsiveBadge variant={status.variant}>{status.icon}</ResponsiveBadge>;
      }
    }
  ];

  const handleEdit = (item: StockItem) => {
    if (!canEditArticles) return;
    setEditingItem(item);
    setIsDialogOpen(true);
  };

  const handleDuplicate = (item: StockItem) => {
    if (!item.productId) return;
    setDuplicatingItem({ productId: item.productId, name: item.name });
    setIsDuplicateDialogOpen(true);
  };

  const handleUpdateQuantity = async (itemId: string, newQuantity: number) => {
    updateQuantityMutation.mutate({ itemId, quantity: newQuantity });
  };

  const handleDialogClose = () => {
    setIsDialogOpen(false);
    setEditingItem(null);
    refetchStock();
  };

  const handleDuplicateDialogClose = () => {
    setIsDuplicateDialogOpen(false);
    setDuplicatingItem(null);
    void refetchStock();
  };

  const handleViewDetails = (item: StockItem) => {
    setDetailsItem(item);
    setIsDetailsDialogOpen(true);
  };

  const handleDetailsDialogClose = () => {
    setIsDetailsDialogOpen(false);
    setDetailsItem(null);
  };

  const handleDelete = (item: StockItem) => {
    if (!canEditArticles) return;
    setDeleteProduct(null);
    setDeleteItem(item);
    setIsDeleteDialogOpen(true);
  };

  const confirmDelete = async () => {
    if (!canEditArticles) return;
    if (deleteProduct) {
      deleteProductMutation.mutate(deleteProduct.productId, {
        onSuccess: () => { setIsDeleteDialogOpen(false); setDeleteProduct(null); void refetchStock(); }
      });
      return;
    }
    if (!deleteItem) return;
    
    // Use the mutation instead of direct removal
    deleteStockMutation.mutate(deleteItem.id, {
      onSuccess: () => {
        setIsDeleteDialogOpen(false);
        setDeleteItem(null);
      }
    });
  };

  const handleRequestPurchase = (item: StockItem) => {
    setPurchaseItem(item);
    setIsPurchaseDialogOpen(true);
  };

  const handleExportExcel = async () => {
    setIsExporting(true);
    try {
      const effectiveBaseId = baseId || (selectedBase !== 'all' ? selectedBase : undefined);
      const result = await exportInventoryToExcel({
        baseId: effectiveBaseId,
        category: selectedCategory,
        searchTerm,
        onlyLowStock: showLowStock,
      });
      toast({
        title: 'Export Excel généré',
        description: `${result.count} article(s) exporté(s) — ${result.fileName}`,
      });
    } catch (error: any) {
      toast({
        title: "Erreur d'export",
        description: error?.message || "Impossible de générer le fichier Excel",
        variant: 'destructive',
      });
    } finally {
      setIsExporting(false);
    }
  };

  const handleViewProductDetails = (product: StockProduct) => {
    setDetailsProduct(stockProducts.find(candidate => candidate.productId === product.productId) || product);
    setIsProductDetailsOpen(true);
  };

  const handleProductPurchase = (product: StockProduct) => {
    const level = product.levels.find((l) => l.baseId === user?.baseId) || product.levels[0];
    if (level) handleRequestPurchase(level);
  };

  const handleEditLevel = (level: StockProductLevel) => {
    setIsProductDetailsOpen(false);
    handleEdit(level);
  };

  const handleAddLocation = (product: StockProduct) => {
    setIsProductDetailsOpen(false);
    setDuplicatingItem({ productId: product.productId, name: product.name });
    setIsDuplicateDialogOpen(true);
  };

  const handleEditProduct = (product: StockProduct) => {
    const fullProduct = stockProducts.find(candidate => candidate.productId === product.productId) || product;
    const level = fullProduct.levels.find(candidate => candidate.baseId === selectedBase) || fullProduct.levels[0];
    if (level && canEditArticles) handleEditLevel(level);
  };

  const handleDeleteProduct = (product: StockProduct) => {
    if (!canEditArticles) return;
    setIsProductDetailsOpen(false);
    setDeleteItem(null);
    setDeleteProduct(stockProducts.find(candidate => candidate.productId === product.productId) || product);
    setIsDeleteDialogOpen(true);
  };

  const canManageStock = ['direction', 'chef_base', 'administratif'].includes(user?.role || '');
  const canRequestPurchase = ['chef_base', 'administratif'].includes(user?.role || '');
  const canMergeProducts = canEditArticles;


  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">Gestion du Stock</h1>
          <p className="text-gray-600 mt-1 sm:mt-2 text-sm sm:text-base">
            Suivi des articles et approvisionnements
          </p>
        </div>
        {canManageStock && (
          <div className="flex flex-col sm:flex-row gap-2">
            <Button
              variant="outline"
              onClick={downloadStockTemplate}
              className="border-marine-200 text-marine-700 hover:bg-marine-50 text-sm"
            >
              <Download className="h-4 w-4 mr-2" />
              <span className="hidden xs:inline">Modèle Excel</span>
              <span className="xs:hidden">Modèle</span>
            </Button>
            <Button
              variant="outline"
              onClick={() => setIsImportDialogOpen(true)}
              className="border-marine-200 text-marine-700 hover:bg-marine-50 text-sm"
            >
              <FileSpreadsheet className="h-4 w-4 mr-2" />
              <span className="hidden xs:inline">Importer Excel</span>
              <span className="xs:hidden">Import</span>
            </Button>
            <Button
              variant="outline"
              onClick={() => setIsInventoryDialogOpen(true)}
              className="border-marine-200 text-marine-700 hover:bg-marine-50 text-sm"
            >
              <ClipboardList className="h-4 w-4 mr-2" />
              <span className="hidden xs:inline">Inventaire</span>
              <span className="xs:hidden">Invent.</span>
            </Button>
            <Button
              variant="outline"
              onClick={handleExportExcel}
              disabled={isExporting}
              className="border-marine-200 text-marine-700 hover:bg-marine-50 text-sm"
            >
              <FileSpreadsheet className="h-4 w-4 mr-2" />
              <span className="hidden xs:inline">{isExporting ? 'Export...' : 'Exporter Excel'}</span>
              <span className="xs:hidden">Export</span>
            </Button>

            {canMergeProducts && (
              <Button
                variant="outline"
                onClick={() => setIsMergeDialogOpen(true)}
                className="border-marine-200 text-marine-700 hover:bg-marine-50 text-sm"
              >
                <Merge className="h-4 w-4 mr-2" />
                <span className="hidden xs:inline">Fusionner des fiches</span>
                <span className="xs:hidden">Fusion</span>
              </Button>
            )}

            {canCreateArticles && <Button
              onClick={() => setIsDialogOpen(true)}
              className="bg-marine-600 hover:bg-marine-700 text-sm"
            >
              <Plus className="h-4 w-4 mr-2" />
              <span className="hidden xs:inline">Ajouter un article</span>
              <span className="xs:hidden">Ajouter</span>
            </Button>}
          </div>
        )}
      </div>


      <PendingPartsApproval onValidated={() => { void refetchStock(); }} />

      <div className="bg-white rounded-lg shadow-sm border">
        <div className="p-3 sm:p-6 border-b">
          <div className="flex items-center space-x-4">
            <div className="relative flex-1 max-w-md">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-4 w-4" />
              <Input
                placeholder="Rechercher un article..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="pl-10"
              />
            </div>
          </div>

          {!isGlobalRole && (
            <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Affichage du stock">
              <Button size="sm" variant={stockView === 'local' ? 'default' : 'outline'} onClick={() => setStockView('local')}>
                Uniquement en stock chez nous
              </Button>
              <Button size="sm" variant={stockView === 'catalog' ? 'default' : 'outline'} onClick={() => setStockView('catalog')}>
                Tout le catalogue
              </Button>
            </div>
          )}

          <StockFilters
            categories={categories}
            selectedCategory={selectedCategory}
            onCategoryChange={setSelectedCategory}
            bases={bases}
            selectedBase={selectedBase}
            onBaseChange={setSelectedBase}
            showLowStock={showLowStock}
            onLowStockChange={setShowLowStock}
            userRole={user?.role}
            userBaseId={user?.baseId}
          />
        </div>

        <div className="p-4 sm:p-6">
          {isMobile && !isGlobalRole && filteredItems.length > 0 && (
            <div className="mb-3 flex items-center gap-2">
              <Checkbox
                id="select-all-mobile-stock"
                checked={allFilteredItemsSelected}
                onCheckedChange={() => toggleAllLabels(filteredItems.map(createItemLabel))}
              />
              <label htmlFor="select-all-mobile-stock" className="cursor-pointer text-sm">
                Sélectionner les {filteredItems.length} article(s) affiché(s)
              </label>
            </div>
          )}

          {selectedLabels.length > 0 && (
            <div className="mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-marine-200 bg-marine-50 p-3">
              <p className="text-sm font-medium text-marine-900">
                {selectedLabels.length} référence(s) sélectionnée(s)
              </p>
              <div className="flex gap-2">
                <Button variant="ghost" size="sm" onClick={() => setSelectedLabels([])}>
                  Vider
                </Button>
                <Button size="sm" onClick={() => setIsLabelsDialogOpen(true)}>
                  <Printer className="mr-2 h-4 w-4" />
                  Imprimer les étiquettes ({selectedLabels.length})
                </Button>
              </div>
            </div>
          )}

          {isGlobalRole || stockView === 'catalog' ? (
            <StockProductTable
              products={filteredProducts}
              bases={isGlobalRole ? bases : bases.filter((base: any) => base.id === user?.baseId)}
              isLoading={isLoadingProducts}
              onViewDetails={handleViewProductDetails}
              onRequestPurchase={handleProductPurchase}
              canRequestPurchase={canRequestPurchase}
              filteredBaseId={isGlobalRole ? selectedBase : user?.baseId}
              onEdit={canEditArticles ? handleEditProduct : undefined}
              onDelete={canEditArticles ? handleDeleteProduct : undefined}
              selectedIds={selectedLabelIds}
              onToggleSelection={(product) => toggleLabel(createProductLabel(product, selectedBase))}
              onToggleAllSelection={(products) => toggleAllLabels(products.map((product) => createProductLabel(product, selectedBase)))}
            />
          ) : isLoading ? (
            <div className="flex items-center justify-center py-8">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-marine-600"></div>
            </div>
          ) : isMobile ? (
            <MobileTable
              data={filteredItems}
              columns={canRequestPurchase ? [...mobileColumns, {
                key: 'achats',
                label: 'Achats',
                render: (_: any, item: StockItem) => (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 w-8 p-0 text-marine-600"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRequestPurchase(item);
                    }}
                    title="Demande d'achats"
                  >
                    <ShoppingCart className="h-4 w-4" />
                  </Button>
                )
              }] : mobileColumns}
              onRowClick={handleViewDetails}
            />
          ) : (
            <StockTable
              items={filteredItems}
              isLoading={isLoading}
              onEdit={handleEdit}
              onDuplicate={handleDuplicate}
              onUpdateQuantity={handleUpdateQuantity}
              onDelete={handleDelete}
              onViewDetails={handleViewDetails}
              onRequestPurchase={handleRequestPurchase}
              canRequestPurchase={canRequestPurchase}
              canManage={canManageStock}
              canEdit={canEditArticles}
              userBaseId={user?.baseId}
              selectedIds={selectedLabelIds}
              onToggleSelection={(item) => toggleLabel(createItemLabel(item))}
              onToggleAllSelection={(items) => toggleAllLabels(items.map(createItemLabel))}
            />
          )}
        </div>

      </div>

      <StockDialog
        isOpen={isDialogOpen}
        onClose={handleDialogClose}
        item={editingItem}
      />

      <StockImportDialog
        isOpen={isImportDialogOpen}
        onClose={() => setIsImportDialogOpen(false)}
      />

      <StockInventoryDialog
        isOpen={isInventoryDialogOpen}
        onClose={() => setIsInventoryDialogOpen(false)}
        items={stockItems}
        bases={bases}
        userRole={user?.role}
        userBaseId={user?.baseId}
        onValidated={refetchStock}
      />


      <StockDuplicateDialog
        isOpen={isDuplicateDialogOpen}
        onClose={handleDuplicateDialogClose}
        item={duplicatingItem}
      />

      <StockItemDetailsDialog
        item={detailsItem}
        isOpen={isDetailsDialogOpen}
        onClose={handleDetailsDialogClose}
      />

      <StockProductDetailsDialog
        product={detailsProduct}
        isOpen={isProductDetailsOpen}
        onClose={() => {
          setIsProductDetailsOpen(false);
          setDetailsProduct(null);
        }}
        onEditLevel={handleEditLevel}
        onEditProduct={canEditArticles ? handleEditProduct : undefined}
        onDeleteProduct={canEditArticles ? handleDeleteProduct : undefined}
        onAddLocation={handleAddLocation}
        onRequestPurchase={canRequestPurchase ? handleRequestPurchase : undefined}
      />

      <StockMergeProductsDialog
        isOpen={isMergeDialogOpen}
        onClose={() => setIsMergeDialogOpen(false)}
        products={stockProducts}
      />

      <StockLabelsPrintDialog
        isOpen={isLabelsDialogOpen}
        onClose={() => setIsLabelsDialogOpen(false)}
        labels={selectedLabels}
        onClearSelection={() => setSelectedLabels([])}
      />

      <QuickSupplyRequestDialog
        item={purchaseItem}
        isOpen={isPurchaseDialogOpen}
        onClose={() => {
          setIsPurchaseDialogOpen(false);
          setPurchaseItem(null);
        }}
      />



      <AlertDialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirmer la suppression</AlertDialogTitle>
            <AlertDialogDescription>
              Êtes-vous sûr de vouloir supprimer l'article <strong>{deleteProduct?.name || deleteItem?.name}</strong> ?
              {deleteProduct && <span className="block mt-2">La fiche et ses {deleteProduct.levels.length} emplacement(s) seront supprimés, toutes bases confondues.</span>}
              Cette action est irréversible.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
              <AlertDialogAction
                onClick={confirmDelete}
                disabled={deleteStockMutation.isPending || deleteProductMutation.isPending}
                className="bg-red-600 hover:bg-red-700"
              >
                {deleteStockMutation.isPending || deleteProductMutation.isPending ? 'Suppression...' : 'Supprimer'}
              </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}