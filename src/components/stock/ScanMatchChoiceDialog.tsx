import React from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Package } from 'lucide-react';
import { CODE_MATCH_REASON_LABELS, type CodeMatchCandidate } from '@/lib/stockCodeMatch';

export interface ScanChoiceItem {
  id: string;
  name: string;
  reference?: string | null;
  barcode?: string | null;
  catalogBarcode?: string | null;
  supplierReference?: string | null;
  quantity?: number | null;
}

interface ScanMatchChoiceDialogProps<T extends ScanChoiceItem> {
  open: boolean;
  code: string;
  /** True when several articles carry exactly the scanned code. */
  exact: boolean;
  candidates: CodeMatchCandidate<T>[];
  onSelect: (candidate: CodeMatchCandidate<T>) => void;
  onClose: () => void;
  /** Shown only for a code no article carries exactly, to users allowed to create articles. */
  onCreate?: () => void;
}

/** Lets the user pick the right article when a scanned code does not identify a single one. */
export function ScanMatchChoiceDialog<T extends ScanChoiceItem>({ open, code, exact, candidates, onSelect, onClose, onCreate }: ScanMatchChoiceDialogProps<T>) {
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="w-[95vw] max-w-[95vw] sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{exact ? 'Plusieurs articles portent ce code' : 'Code non reconnu avec certitude'}</DialogTitle>
          <DialogDescription>
            {exact
              ? `Le code « ${code} » est enregistré sur plusieurs fiches. Choisissez l'article concerné.`
              : `Aucun article ne porte exactement le code « ${code} ». Choisissez l'article concerné parmi ceux qui s'en rapprochent, ou annulez.`}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          {candidates.map((candidate) => {
            const { item, reason } = candidate;
            const barcode = item.barcode || item.catalogBarcode;
            return (
              <Button
                key={item.id}
                type="button"
                variant="outline"
                className="h-auto w-full justify-start whitespace-normal p-3 text-left"
                onClick={() => onSelect(candidate)}
              >
                <div className="flex w-full items-start gap-3">
                  <Package className="mt-0.5 h-5 w-5 flex-shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="break-words font-medium">{item.name}</div>
                    <div className="break-words text-xs text-muted-foreground">
                      {[
                        item.reference && `Réf : ${item.reference}`,
                        item.supplierReference && `Réf fournisseur : ${item.supplierReference}`,
                        barcode && `Code-barres : ${barcode}`,
                      ].filter(Boolean).join(' • ') || 'Aucune référence enregistrée'}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="secondary" className="text-xs">{CODE_MATCH_REASON_LABELS[reason]}</Badge>
                      {item.quantity != null && <span className="text-xs text-muted-foreground">Stock : {item.quantity}</span>}
                    </div>
                  </div>
                </div>
              </Button>
            );
          })}
        </div>

        <DialogFooter className="gap-2">
          {onCreate && !exact && (
            <Button type="button" variant="secondary" onClick={onCreate}>Aucun de ces articles — créer la fiche</Button>
          )}
          <Button type="button" variant="outline" onClick={onClose}>Annuler</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
