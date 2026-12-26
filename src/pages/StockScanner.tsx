import { useWorkingBase } from '@/hooks/useWorkingBase';
import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { StockScanner } from '@/components/stock/StockScanner';
import { useStockProducts } from '@/hooks/useStockProducts';
import { canWriteAnyStockBase } from '@/lib/stockPermissions';
import { supabase } from '@/integrations/supabase/client';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { buildScannerCatalog } from '@/lib/stockCatalog';

export default function StockScannerPage() {
  const { user } = useAuth();
  const canChooseBase = canWriteAnyStockBase(user?.role);
  const [selectedBaseId, setSelectedBaseId] = useState('');
  const { data: products = [], refetch } = useStockProducts();
  const { data: bases = [] } = useQuery({
    queryKey: ['bases'],
    queryFn: async () => {
      const { data, error } = await supabase.from('bases').select('id, name').order('name');
      if (error) throw error;
      return data;
    },
  });

  const { baseId: workingBaseId } = useWorkingBase();
  useEffect(() => {
    if (!selectedBaseId && workingBaseId) setSelectedBaseId(workingBaseId);
  }, [workingBaseId, selectedBaseId]);

  // Technicians and base managers always work on their own base.
  const activeBaseId = canChooseBase ? selectedBaseId : user?.baseId || '';
  const activeBaseName = bases.find((base) => base.id === activeBaseId)?.name || '';
  const stockItems = useMemo(() => buildScannerCatalog(products, activeBaseId, activeBaseName), [products, activeBaseId, activeBaseName]);

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">Scanner Stock</h1>
          <p className="text-gray-600 mt-1 sm:mt-2 text-sm sm:text-base">
            Scannez les codes-barres pour gérer rapidement votre stock
          </p>
        </div>
        <div className="w-full sm:w-64 space-y-1">
          <Label htmlFor="scanner-base">Base du stock</Label>
          {canChooseBase ? (
            <Select value={selectedBaseId} onValueChange={setSelectedBaseId}>
              <SelectTrigger id="scanner-base"><SelectValue placeholder="Choisir une base" /></SelectTrigger>
              <SelectContent>
                {bases.map((base) => <SelectItem key={base.id} value={base.id}>{base.name}</SelectItem>)}
              </SelectContent>
            </Select>
          ) : (
            <p id="scanner-base" className="rounded-md border bg-muted px-3 py-2 text-sm">{activeBaseName || 'Votre base'}</p>
          )}
        </div>
      </div>

      <div className="bg-white rounded-lg shadow-sm border p-4 sm:p-6">
        {activeBaseId ? (
          <StockScanner stockItems={stockItems} activeBaseId={activeBaseId} onRefreshStock={() => { void refetch(); }} />
        ) : (
          <p className="text-sm text-muted-foreground">Choisissez la base sur laquelle mettre à jour le stock.</p>
        )}
      </div>
    </div>
  );
}
