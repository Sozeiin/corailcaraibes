import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { MapPin } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';
import { StockItem } from '@/types';
import { withBrandColumnFallback } from '@/lib/supabaseFallbacks';
import { buildStockLocation } from '@/lib/stockLocationRules';
import { invalidateStockQueries } from '@/lib/queryInvalidation';

interface StockDuplicateDialogProps {
  isOpen: boolean;
  onClose: () => void;
  item: StockItem | null;
}

export function StockDuplicateDialog({ isOpen, onClose, item }: StockDuplicateDialogProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [loading, setLoading] = useState(false);
  const [formData, setFormData] = useState({
    baseId: '',
    quantity: 0,
    location: '',
  });

  // Récupérer les bases disponibles
  const [bases, setBases] = useState<Array<{ id: string; name: string }>>([]);

  React.useEffect(() => {
    const fetchBases = async () => {
      setBases([]);
      if (!item || !user?.id) return;
      const { data: source, error: sourceError } = await supabase.from('stock_items').select('product_id').eq('id', item.id).single();
      if (sourceError || !source?.product_id) return;
      const [{ data }, { data: levels }] = await Promise.all([
        supabase.from('bases').select('id, name').order('name'),
        supabase.from('stock_items').select('base_id').eq('product_id', source.product_id),
      ]);
      const occupied = new Set((levels || []).map(level => level.base_id));
      setBases((data || []).filter(base => !occupied.has(base.id)));
    };

    if (isOpen) {
      fetchBases();
      setFormData({
        baseId: '',
        quantity: 0,
        location: '',
      });
    }
  }, [isOpen, user, item]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!item || !formData.baseId) return;

    setLoading(true);
    try {
      // Reload the persisted link: never let the legacy insert trigger create a product copy.
      const { data: source, error: sourceError } = await supabase.from('stock_items').select('product_id').eq('id', item.id).single();
      if (sourceError) throw sourceError;
      if (!source?.product_id) throw new Error('La fiche produit de cet article est introuvable.');
      const { data: existing, error: existingError } = await supabase.from('stock_items').select('id').eq('product_id', source.product_id).eq('base_id', formData.baseId).maybeSingle();
      if (existingError) throw existingError;
      if (existing) throw new Error('Cet article possède déjà un emplacement dans cette base.');
      const stockData = buildStockLocation(item, source.product_id, formData.baseId, formData.quantity, formData.location);

      const response = await withBrandColumnFallback(
        async () =>
          await supabase
            .from('stock_items')
            .insert(stockData)
            .select()
            .single(),
        async () => {
          const { brand: _brand, ...fallbackStockData } = stockData;
          return await supabase
            .from('stock_items')
            .insert(fallbackStockData)
            .select()
            .single();
        }
      );

      const { error } = response.result;

      if (error) throw error;

      if (response.usedFallback) {
        toast({
          title: 'Marque non enregistrée',
          description:
            "L'emplacement a été enregistré sans cette information.",
        });
      }

      toast({
        title: 'Emplacement ajouté',
        description: `L'article "${item.name}" a été ajouté sur la nouvelle base.`,
      });

      invalidateStockQueries(queryClient);
      await queryClient.invalidateQueries({ queryKey: ['stock-products'] });
      onClose();
    } catch (error: unknown) {
      toast({
        title: 'Erreur',
        description: error instanceof Error ? error.message : "Impossible d'ajouter cet emplacement ; vérifiez qu'il n'existe pas déjà et que vous avez accès à cette base.",
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  };

  if (!item) return null;

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MapPin className="h-5 w-5" />
            Ajouter un emplacement
          </DialogTitle>
          <DialogDescription>
            Ajouter "{item.name}" sur une autre base avec des paramètres spécifiques.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <Label htmlFor="base">Base de destination *</Label>
            <Select
              value={formData.baseId}
              onValueChange={(value) => setFormData(prev => ({ ...prev, baseId: value }))}
              required
            >
              <SelectTrigger>
                <SelectValue placeholder="Sélectionner une base" />
              </SelectTrigger>
              <SelectContent>
                {bases.map((base) => (
                  <SelectItem key={base.id} value={base.id}>
                    {base.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div>
            <Label htmlFor="quantity">Quantité</Label>
            <Input
              id="quantity"
              type="number"
              min="0"
              step="1"
              value={formData.quantity}
              onChange={(e) => setFormData(prev => ({ ...prev, quantity: parseInt(e.target.value) || 0 }))}
            />
          </div>

          <div>
            <Label htmlFor="location">Emplacement</Label>
            <Input
              id="location"
              value={formData.location}
              onChange={(e) => setFormData(prev => ({ ...prev, location: e.target.value }))}
              placeholder="Emplacement sur la nouvelle base"
            />
          </div>

          <div className="flex justify-end gap-3 pt-4">
            <Button type="button" variant="outline" onClick={onClose} disabled={loading}>
              Annuler
            </Button>
            <Button type="submit" disabled={loading || !formData.baseId}>
              {loading ? 'Ajout...' : "Ajouter l'emplacement"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}