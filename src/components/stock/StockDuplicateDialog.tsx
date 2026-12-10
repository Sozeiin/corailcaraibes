import React, { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { MapPin } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';
import { invalidateStockQueries } from '@/lib/queryInvalidation';
import { canWriteAnyStockBase } from '@/lib/stockPermissions';

export interface CatalogArticleRef {
  productId: string;
  name: string;
}

interface StockDuplicateDialogProps {
  isOpen: boolean;
  onClose: () => void;
  item: CatalogArticleRef | null;
}

/** Puts an existing catalog article in stock on a base, without touching the catalog article itself. */
export function StockDuplicateDialog({ isOpen, onClose, item }: StockDuplicateDialogProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [loading, setLoading] = useState(false);
  const [bases, setBases] = useState<Array<{ id: string; name: string }>>([]);
  const [formData, setFormData] = useState({ baseId: '', quantity: 0, location: '' });

  useEffect(() => {
    if (!isOpen || !item || !user?.id) return;
    const load = async () => {
      setBases([]);
      const [{ data }, { data: levels }] = await Promise.all([
        supabase.from('bases').select('id, name').order('name'),
        supabase.from('stock_items').select('base_id').eq('product_id', item.productId),
      ]);
      const occupied = new Set((levels || []).map((level) => level.base_id));
      const allowed = (data || []).filter((base) => !occupied.has(base.id)
        && (canWriteAnyStockBase(user.role) || base.id === user.baseId));
      setBases(allowed);
      setFormData({ baseId: allowed.length === 1 ? allowed[0].id : '', quantity: 0, location: '' });
    };
    void load();
  }, [isOpen, user, item]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!item || !formData.baseId) return;
    setLoading(true);
    try {
      if (!Number.isInteger(formData.quantity) || formData.quantity < 0) throw new Error('Quantité invalide.');
      // The database copies the catalog details (name, photo, references) from the linked article.
      const { error } = await supabase.from('stock_items').insert({
        product_id: item.productId,
        name: item.name,
        base_id: formData.baseId,
        quantity: formData.quantity,
        location: formData.location || null,
      });
      if (error) {
        if (error.code === '23505') throw new Error('Cet article est déjà en stock sur cette base.');
        throw error;
      }
      toast({ title: 'Article mis en stock', description: `« ${item.name} » est maintenant suivi sur cette base.` });
      invalidateStockQueries(queryClient);
      await queryClient.invalidateQueries({ queryKey: ['stock-products'] });
      onClose();
    } catch (error: unknown) {
      toast({
        title: 'Erreur',
        description: error instanceof Error ? error.message : "Impossible de mettre cet article en stock sur cette base.",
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
            Mettre en stock sur une base
          </DialogTitle>
          <DialogDescription>
            « {item.name} » reste la même fiche du catalogue ; seuls la quantité et l’emplacement de la base sont ajoutés.
          </DialogDescription>
        </DialogHeader>

        {bases.length === 0 ? (
          <p className="text-sm text-muted-foreground">Cet article est déjà en stock sur toutes les bases que vous pouvez gérer.</p>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <Label htmlFor="catalog-stock-base">Base *</Label>
              <Select value={formData.baseId} onValueChange={(value) => setFormData((prev) => ({ ...prev, baseId: value }))}>
                <SelectTrigger id="catalog-stock-base"><SelectValue placeholder="Sélectionner une base" /></SelectTrigger>
                <SelectContent>
                  {bases.map((base) => <SelectItem key={base.id} value={base.id}>{base.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="catalog-stock-quantity">Quantité reçue</Label>
              <Input id="catalog-stock-quantity" type="number" min="0" step="1" value={formData.quantity}
                onChange={(e) => setFormData((prev) => ({ ...prev, quantity: parseInt(e.target.value) || 0 }))} />
            </div>
            <div>
              <Label htmlFor="catalog-stock-location">Emplacement dans l’atelier</Label>
              <Input id="catalog-stock-location" value={formData.location} placeholder="Ex. Étagère B3"
                onChange={(e) => setFormData((prev) => ({ ...prev, location: e.target.value }))} />
            </div>
            <div className="flex justify-end gap-3 pt-4">
              <Button type="button" variant="outline" onClick={onClose} disabled={loading}>Annuler</Button>
              <Button type="submit" disabled={loading || !formData.baseId}>{loading ? 'Enregistrement...' : 'Mettre en stock'}</Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
