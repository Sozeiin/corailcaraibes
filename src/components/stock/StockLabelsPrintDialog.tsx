import React, { useEffect, useMemo, useState } from 'react';
import { Minus, Plus, Printer, Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import {
  createDefaultLabelQuantities,
  normalizeLabelQuantity,
  StockLabel,
  StockLabelQuantities,
  STOCK_LABELS_PER_A4_PAGE,
} from '@/lib/stockLabels';
import { downloadStockLabelsPdf } from '@/utils/stockLabelsPdf';

interface StockLabelsPrintDialogProps {
  isOpen: boolean;
  onClose: () => void;
  labels: StockLabel[];
  onClearSelection: () => void;
}

export function StockLabelsPrintDialog({
  isOpen,
  onClose,
  labels,
  onClearSelection,
}: StockLabelsPrintDialogProps) {
  const [quantities, setQuantities] = useState<StockLabelQuantities>({});
  const [isGenerating, setIsGenerating] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    if (isOpen) setQuantities(createDefaultLabelQuantities(labels));
  }, [isOpen, labels]);

  const labelCount = useMemo(
    () => labels.reduce((total, label) => total + normalizeLabelQuantity(quantities[label.id] ?? 1), 0),
    [labels, quantities],
  );
  const pageCount = Math.ceil(labelCount / STOCK_LABELS_PER_A4_PAGE);

  const setQuantity = (labelId: string, value: number) => {
    setQuantities((current) => ({ ...current, [labelId]: normalizeLabelQuantity(value) }));
  };

  const handleGenerate = async () => {
    setIsGenerating(true);
    try {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
      const result = downloadStockLabelsPdf(labels, quantities);
      toast({
        title: 'Planche d’étiquettes générée',
        description: `${result.labelCount} étiquette(s) sur ${result.pageCount} page(s) A4.`,
      });
    } catch (error: any) {
      toast({
        title: 'Impossible de générer les étiquettes',
        description: error?.message || 'Vérifiez les codes-barres des références sélectionnées.',
        variant: 'destructive',
      });
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open && !isGenerating) onClose(); }}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Printer className="h-5 w-5" />
            Imprimer les étiquettes
          </DialogTitle>
          <DialogDescription>
            8 étiquettes par page A4 (2 colonnes × 4 lignes). Chaque référence est répétée selon la quantité choisie.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-md bg-muted p-3 text-sm">
          <span><strong>{labelCount}</strong> étiquette(s) · <strong>{pageCount}</strong> page(s) A4</span>
          <Button variant="outline" size="sm" onClick={() => setQuantities(createDefaultLabelQuantities(labels))}>
            Tout remettre à 1
          </Button>
        </div>

        <div className="max-h-[45vh] space-y-2 overflow-y-auto pr-1">
          {labels.map((label) => {
            const quantity = normalizeLabelQuantity(quantities[label.id] ?? 1);
            return (
              <div key={label.id} className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-lg border p-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium" title={label.name}>{label.name}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {label.reference ? `Réf. ${label.reference}` : label.barcode}
                    {label.supplierReference ? ` · Fournisseur ${label.supplierReference}` : ''}
                  </p>
                  <p className="truncate font-mono text-xs text-muted-foreground">{label.barcode}</p>
                </div>
                <div className="flex items-center gap-2 self-end sm:self-auto">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label={`Retirer un exemplaire pour ${label.name}`}
                    disabled={quantity <= 1}
                    onClick={() => setQuantity(label.id, quantity - 1)}
                  >
                    <Minus className="h-4 w-4" />
                  </Button>
                  <Input
                    type="number"
                    min={1}
                    step={1}
                    inputMode="numeric"
                    aria-label={`Nombre d’étiquettes pour ${label.name}`}
                    className="w-20 text-center"
                    value={quantity}
                    onChange={(event) => setQuantity(label.id, event.target.valueAsNumber)}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label={`Ajouter un exemplaire pour ${label.name}`}
                    onClick={() => setQuantity(label.id, quantity + 1)}
                  >
                    <Plus className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>

        <p className="text-xs text-muted-foreground">
          Dans la boîte de dialogue d’impression, choisissez le format A4 et l’échelle 100 % (taille réelle).
        </p>

        <DialogFooter className="sm:justify-between">
          <Button
            variant="ghost"
            className="text-destructive"
            disabled={isGenerating}
            onClick={() => { onClearSelection(); onClose(); }}
          >
            <Trash2 className="mr-2 h-4 w-4" />
            Vider la sélection
          </Button>
          <Button onClick={handleGenerate} disabled={isGenerating || labels.length === 0}>
            <Printer className="mr-2 h-4 w-4" />
            {isGenerating ? 'Génération…' : 'Télécharger le PDF à imprimer'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
