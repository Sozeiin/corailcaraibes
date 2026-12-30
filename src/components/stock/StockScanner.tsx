import React, { useState, useCallback } from 'react';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { useQueryClient } from '@tanstack/react-query';
import { useIsMobile } from '@/hooks/use-mobile';
import { 
  QrCode, 
  Camera, 
  Plus,
  Minus,
  Package,
  Scan,
  Check,
  X,
  Download
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { CreateStockItemFromScanner } from './CreateStockItemFromScanner';
import { StockItemAutocomplete } from './StockItemAutocomplete';
import { OrderLinkDialog } from './OrderLinkDialog';
import { StockMovementDialog } from './StockMovementDialog';
import { ShipmentReceptionDialog } from '../shipments/ShipmentReceptionDialog';
import { useCanCreateCatalogArticle } from '@/hooks/useCanCreateCatalogArticle';
import { safeRemoveChild, safeRemoveById, safeRemoveBySelector } from '@/lib/domUtils';
import { CODE_MATCH_REASON_LABELS, escapeLikePattern, isAcceptableScanCode, matchStockItemsByCode, type CodeMatchCandidate } from '@/lib/stockCodeMatch';
import { ScanMatchChoiceDialog } from './ScanMatchChoiceDialog';

interface StockScannerProps {
  stockItems: any[];
  onRefreshStock?: () => void;
  /** Base whose stock is changed; fixed to the user's base for base roles. */
  activeBaseId: string;
}

interface ScannedOperation {
  id: number;
  code: string;
  timestamp: string;
  operation: 'add' | 'remove';
  quantity: number;
  stockItem: any | null;
  status: 'pending' | 'completed' | 'error';
  isImported?: boolean;
  sourceBase?: string;
  /** Why this article was recognised, shown to the user before validating. */
  matchLabel?: string;
  /** Stable id so a retried operation is never counted twice. */
  movementId: string;
}

export function StockScanner({ stockItems, onRefreshStock, activeBaseId }: StockScannerProps) {
  const { toast } = useToast();
  const { user } = useAuth();
  const canCreateArticles = useCanCreateCatalogArticle();
  const queryClient = useQueryClient();
  const isMobile = useIsMobile();
  const [currentOperation, setCurrentOperation] = useState<'add' | 'remove' | null>(null);
  const [scannedCode, setScannedCode] = useState('');
  const [selectedQuantity, setSelectedQuantity] = useState(1);
  const [isScanning, setIsScanning] = useState(false);
  const [operations, setOperations] = useState<ScannedOperation[]>([]);
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
  const [codeToCreate, setCodeToCreate] = useState('');
  const [isOrderLinkDialogOpen, setIsOrderLinkDialogOpen] = useState(false);
  const [pendingLinkOperation, setPendingLinkOperation] = useState<ScannedOperation | null>(null);
  const [showMovementDialog, setShowMovementDialog] = useState(false);
  const [movementData, setMovementData] = useState<{
    stockItem: { id: string; name: string; quantity: number };
    removedQuantity: number;
  } | null>(null);
  
  // États pour la réception d'expéditions
  const [detectedShipment, setDetectedShipment] = useState<any | null>(null);
  const [showShipmentDialog, setShowShipmentDialog] = useState(false);
  const [currentScannedItem, setCurrentScannedItem] = useState<{ reference: string; name: string; code: string; operation: 'add' | 'remove' } | null>(null);
  // Articles to choose from when a scanned code does not identify a single one.
  const [matchChoice, setMatchChoice] = useState<{
    code: string;
    operation: 'add' | 'remove';
    exact: boolean;
    candidates: CodeMatchCandidate<any>[];
  } | null>(null);
  
  // Debug logs for dialog state
  console.log('CreateDialog state:', { isCreateDialogOpen, codeToCreate });

  const validateBarcodeFormat = useCallback((code: string): boolean => isAcceptableScanCode(code), []);

  const enhanceImageForScanning = useCallback((canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) => {
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imageData.data;
    
    // Amélioration de contraste pour codes-barres endommagés
    for (let i = 0; i < data.length; i += 4) {
      const brightness = (data[i] + data[i + 1] + data[i + 2]) / 3;
      
      // Augmenter le contraste
      const factor = 1.5;
      const intercept = 128 * (1 - factor);
      
      data[i] = Math.max(0, Math.min(255, data[i] * factor + intercept));     // R
      data[i + 1] = Math.max(0, Math.min(255, data[i + 1] * factor + intercept)); // G
      data[i + 2] = Math.max(0, Math.min(255, data[i + 2] * factor + intercept)); // B
      
      // Conversion binaire pour améliorer la lisibilité
      if (brightness < 128) {
        data[i] = data[i + 1] = data[i + 2] = 0; // Noir
      } else {
        data[i] = data[i + 1] = data[i + 2] = 255; // Blanc
      }
    }
    
    ctx.putImageData(imageData, 0, 0);
  }, []);

  const startScan = async (operation: 'add' | 'remove') => {
    console.log('🚀 DEBUT DU SCAN OPTIMISE - Opération:', operation);
    setCurrentOperation(operation);
    setIsScanning(true);
    
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Caméra non supportée');
      }

      // Configuration caméra optimisée pour la qualité
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { 
          facingMode: 'environment',
          width: { min: 720, ideal: 1920, max: 1920 },
          height: { min: 480, ideal: 1080, max: 1080 },
          frameRate: { ideal: 30, max: 60 }
        }
      });

      // Interface améliorée avec feedback en temps réel
      const overlay = document.createElement('div');
      overlay.id = 'scanner-overlay';
      overlay.style.cssText = `
        position: fixed; top: 0; left: 0; width: 100vw; height: 100vh;
        background: rgba(0,0,0,0.95); z-index: 10000; display: flex; flex-direction: column;
        align-items: center; justify-content: center; padding: 20px;
      `;

      const video = document.createElement('video');
      video.srcObject = stream;
      video.autoplay = true;
      video.playsInline = true;
      video.muted = true;
      video.style.cssText = `
        width: 100%; max-width: 400px; height: 300px; 
        border: 3px solid ${operation === 'add' ? '#22c55e' : '#ef4444'};
        border-radius: 12px; object-fit: cover; 
        box-shadow: 0 0 30px rgba(255,255,255,0.3);
        filter: brightness(1.1) contrast(1.2);
      `;

      // Zone de scan avec animation
      const scanZone = document.createElement('div');
      scanZone.style.cssText = `
        position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%);
        width: 250px; height: 120px; border: 4px solid ${operation === 'add' ? '#22c55e' : '#ef4444'};
        border-radius: 8px; pointer-events: none; z-index: 1;
        background: ${operation === 'add' ? 'rgba(34, 197, 94, 0.1)' : 'rgba(239, 68, 68, 0.1)'};
        animation: pulse 2s infinite;
      `;

      // Ajouter animation CSS
      const style = document.createElement('style');
      style.textContent = `
        @keyframes pulse {
          0%, 100% { opacity: 0.6; transform: translate(-50%, -50%) scale(1); }
          50% { opacity: 1; transform: translate(-50%, -50%) scale(1.02); }
        }
      `;
      document.head.appendChild(style);

      const videoContainer = document.createElement('div');
      videoContainer.style.cssText = 'position: relative; display: inline-block;';
      videoContainer.appendChild(video);
      videoContainer.appendChild(scanZone);

      const title = document.createElement('h2');
      title.textContent = operation === 'add' ? '📥 AJOUTER AU STOCK' : '📤 RETIRER DU STOCK';
      title.style.cssText = `
        color: ${operation === 'add' ? '#22c55e' : '#ef4444'}; 
        margin-bottom: 15px; text-align: center; font-size: 20px; font-weight: bold;
      `;

      const instruction = document.createElement('div');
      instruction.textContent = 'Placez le code-barres dans la zone. Tenez fermement pour les codes endommagés.';
      instruction.style.cssText = `
        color: #ccc; margin-bottom: 15px; text-align: center; font-size: 14px;
      `;

      const status = document.createElement('div');
      status.id = 'scan-status';
      status.textContent = '🔍 Scanner ultra-rapide activé...';
      status.style.cssText = `
        color: white; margin: 15px 0; text-align: center; 
        font-size: 16px; font-weight: bold; min-height: 24px;
      `;

      const qualityIndicator = document.createElement('div');
      qualityIndicator.id = 'quality-indicator';
      qualityIndicator.style.cssText = `
        color: #888; margin: 5px 0; text-align: center; 
        font-size: 12px; min-height: 16px;
      `;

      const closeBtn = document.createElement('button');
      closeBtn.textContent = '✕ FERMER';
      closeBtn.style.cssText = `
        padding: 12px 30px; background: #ef4444; color: white;
        border: none; border-radius: 8px; font-size: 16px; 
        font-weight: bold; cursor: pointer; margin-top: 15px; transition: all 0.2s;
      `;
      closeBtn.onmouseover = () => closeBtn.style.background = '#dc2626';
      closeBtn.onmouseout = () => closeBtn.style.background = '#ef4444';

      overlay.appendChild(title);
      overlay.appendChild(instruction);
      overlay.appendChild(videoContainer);
      overlay.appendChild(status);
      overlay.appendChild(qualityIndicator);
      overlay.appendChild(closeBtn);
      document.body.appendChild(overlay);

      let scanning = true;
      let attemptCount = 0;
      let lastScanTime = 0;
      const scanCooldown = 80; // ms entre tentatives - plus rapide
      
      // Configuration optimisée du lecteur ZXing
      const codeReader = new BrowserMultiFormatReader();

      const cleanup = () => {
        console.log('🧹 NETTOYAGE SCANNER');
        scanning = false;
        stream.getTracks().forEach(track => track.stop());
        safeRemoveById('scanner-overlay');
        // Remove style element that contains pulse animation safely
        const styleElements = document.querySelectorAll('style');
        styleElements.forEach(styleEl => {
          if (styleEl.textContent?.includes('@keyframes pulse')) {
            safeRemoveChild(styleEl);
          }
        });
        setIsScanning(false);
      };

      closeBtn.onclick = cleanup;

      // Attendre que la vidéo soit prête
      await new Promise((resolve) => {
        video.addEventListener('loadedmetadata', () => {
          video.play().then(resolve);
        });
      });

      console.log('🔍 DEMARRAGE DECODAGE ULTRA-OPTIMISE...');
      status.textContent = '🔍 Scan ultra-rapide actif...';

      // Canvas pour préprocessing
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      
      // Fonction de scan optimisée
      const performAdvancedScan = () => {
        if (!scanning) return;
        
        const now = Date.now();
        if (now - lastScanTime < scanCooldown) {
          requestAnimationFrame(performAdvancedScan);
          return;
        }
        lastScanTime = now;
        attemptCount++;

        try {
          // Capturer frame pour analyse
          canvas.width = video.videoWidth || 640;
          canvas.height = video.videoHeight || 480;
          ctx?.drawImage(video, 0, 0, canvas.width, canvas.height);

          // Zone de scan focalisée (crop central)
          const cropX = canvas.width * 0.1;
          const cropY = canvas.height * 0.3;
          const cropWidth = canvas.width * 0.8;
          const cropHeight = canvas.height * 0.4;

          const croppedCanvas = document.createElement('canvas');
          const croppedCtx = croppedCanvas.getContext('2d');
          croppedCanvas.width = cropWidth;
          croppedCanvas.height = cropHeight;
          
          croppedCtx?.drawImage(
            canvas, cropX, cropY, cropWidth, cropHeight,
            0, 0, cropWidth, cropHeight
          );

          // Tentative 1: Image normale
          try {
            const result = codeReader.decodeFromCanvas(croppedCanvas);
            if (scanning && result) {
              const code = result.getText().trim();
              console.log('📷 CODE DETECTE (normal):', code);
              handleSuccessfulScan(code, status, cleanup, operation, attemptCount);
              return;
            }
          } catch (normalError) {
            // Tentative 2: Image améliorée pour codes endommagés
            if (scanning && croppedCtx) {
              try {
                enhanceImageForScanning(croppedCanvas, croppedCtx);
                const enhancedResult = codeReader.decodeFromCanvas(croppedCanvas);
                
                if (scanning && enhancedResult) {
                  const code = enhancedResult.getText().trim();
                  console.log('📷 CODE DETECTE (amélioré):', code);
                  handleSuccessfulScan(code, status, cleanup, operation, attemptCount);
                  return;
                }
              } catch (enhancedError) {
                // Continuer le scan si pas de résultat
              }
            }
          }
          
          // Feedback utilisateur pour codes difficiles
          if (attemptCount % 25 === 0) { // Toutes les 2 secondes environ
            qualityIndicator.textContent = `💡 Conseil: Rapprochez/éloignez le code ou améliorez l'éclairage`;
          }
          if (attemptCount % 40 === 0) {
            status.textContent = '🔍 Recherche intensive pour codes endommagés...';
          }
          
          // Continuer le scan
          if (scanning) {
            requestAnimationFrame(performAdvancedScan);
          }

        } catch (error) {
          console.error('Erreur capture frame:', error);
          requestAnimationFrame(performAdvancedScan);
        }
      };

      // Démarrer le scan optimisé
      requestAnimationFrame(performAdvancedScan);
      
    } catch (error) {
      console.error('❌ ERREUR SCANNER:', error);
      setIsScanning(false);
      toast({
        title: 'Erreur Scanner',
        description: `Impossible d'accéder à la caméra: ${error.message}`,
        variant: 'destructive'
      });
    }
  };

  const handleSuccessfulScan = (code: string, status: HTMLElement, cleanup: () => void, operation: 'add' | 'remove', attemptCount: number) => {
    if (validateBarcodeFormat(code)) {
      console.log(`✅ CODE VALIDE détecté en ${attemptCount} tentatives:`, code);
      status.textContent = `✅ ${code} - Détecté en ${attemptCount} tentatives!`;
      
      setTimeout(() => {
        cleanup();
        processScannedCode(code, operation);
      }, 500);
    } else {
      status.textContent = `⚠️ Code invalide: ${code}`;
      setTimeout(() => {
        status.textContent = '🔍 Scan ultra-rapide actif...';
      }, 1000);
    }
  };

  // An incoming shipment is offered only when one of its lines carries exactly one of these references.
  const detectShipmentForItem = async (references: string[]): Promise<any | null> => {
    try {
      for (const reference of references) {
        const { data, error } = await supabase
          .from('shipment_box_items')
          .select(`
            item_reference,
            item_name,
            quantity,
            box:shipment_boxes!inner(
              preparation:shipment_preparations!inner(
                id,
                reference,
                name,
                status,
                total_boxes,
                total_items,
                tracking_number,
                carrier,
                created_at,
                source_base:bases!shipment_preparations_source_base_id_fkey(name, location)
              )
            )
          `)
          .ilike('item_reference', escapeLikePattern(reference))
          .eq('box.preparation.status', 'shipped')
          .eq('box.preparation.destination_base_id', activeBaseId)
          .limit(1);

        if (error) throw error;

        const firstMatch: any = data?.[0];
        if (firstMatch) {
          return {
            id: firstMatch.box.preparation.id,
            reference: firstMatch.box.preparation.reference,
            name: firstMatch.box.preparation.name,
            source_base: firstMatch.box.preparation.source_base,
            total_boxes: firstMatch.box.preparation.total_boxes,
            total_items: firstMatch.box.preparation.total_items,
            status: firstMatch.box.preparation.status,
            created_at: firstMatch.box.preparation.created_at,
            tracking_number: firstMatch.box.preparation.tracking_number,
            carrier: firstMatch.box.preparation.carrier,
            item_reference: firstMatch.item_reference,
            item_name: firstMatch.item_name,
          };
        }
      }

      return null;
    } catch (error) {
      console.error('Erreur détection expédition:', error);
      return null;
    }
  };

  // Fonction de réception d'un article d'expédition
  const receiveScannedItem = async (code: string, shipment: any) => {
    try {
      // 1. Trouver l'article dans shipment_box_items
      const { data: itemRows, error: itemError } = await supabase
        .from('shipment_box_items')
        .select(`
          *,
          box:shipment_boxes!inner(
            id,
            box_identifier,
            preparation_id
          )
        `)
        .ilike('item_reference', escapeLikePattern(code))
        .eq('box.preparation_id', shipment.id)
        .limit(1);

      if (itemError) throw itemError;
      const itemData: any = itemRows?.[0];
      if (!itemData) throw new Error("Cet article ne figure pas dans l'expédition.");

      // 2. Vérifier si déjà reçu
      const { data: existingReception, error: checkError } = await supabase
        .from('shipment_receptions')
        .select('*')
        .eq('preparation_id', shipment.id)
        .eq('item_reference', itemData.item_reference)
        .maybeSingle();

      if (checkError) throw checkError;

      if (existingReception) {
        // Incrémenter la quantité reçue
        const { error: updateError } = await supabase
          .from('shipment_receptions')
          .update({
            received_quantity: existingReception.received_quantity + 1,
            scanned_at: new Date().toISOString(),
            scanned_by: user?.id,
          })
          .eq('id', existingReception.id);

        if (updateError) throw updateError;
      } else {
        // Créer une nouvelle réception
        const { error: insertError } = await supabase
          .from('shipment_receptions')
          .insert({
            preparation_id: shipment.id,
            box_id: itemData.box.id,
            box_identifier: itemData.box.box_identifier,
            item_reference: itemData.item_reference,
            item_name: itemData.item_name,
            expected_quantity: itemData.quantity,
            received_quantity: 1,
            status: 'partial',
            scanned_by: user?.id,
          });

        if (insertError) throw insertError;
      }

      // 3. Créer ou mettre à jour l'article dans le stock
      const stockItem = await findOrCreateStockItem(itemData, shipment);

      if (stockItem) {
        // Incrémenter la quantité
        const { error: updateStockError } = await supabase
          .from('stock_items')
          .update({
            quantity: (stockItem.quantity || 0) + 1,
            last_updated: new Date().toISOString(),
          })
          .eq('id', stockItem.id);

        if (updateStockError) throw updateStockError;

        queryClient.invalidateQueries({ queryKey: ['stock'] });
        queryClient.invalidateQueries({ queryKey: ['shipment_receptions'] });

        toast({
          title: 'Article reçu',
          description: `${itemData.item_name} ajouté au stock (Expédition: ${shipment.reference})`,
        });
      }
    } catch (error: any) {
      console.error('Erreur réception article:', error);
      toast({
        title: 'Erreur de réception',
        description: error.message || 'Impossible de traiter la réception',
        variant: 'destructive',
      });
    }
  };

  // Fonction pour trouver ou créer un article dans le stock
  const findOrCreateStockItem = async (itemData: any, shipment: any): Promise<any | null> => {
    try {
      // Rechercher l'article existant
      let { data: existingItem, error: searchError } = await supabase
        .from('stock_items')
        .select('*')
        .eq('base_id', activeBaseId)
        .or(`reference.eq.${itemData.item_reference},name.eq.${itemData.item_name}`)
        .maybeSingle();

      if (searchError) throw searchError;

      if (existingItem) {
        return existingItem;
      }

      // Créer un nouvel article
      const { data: newItem, error: createError } = await supabase
        .from('stock_items')
        .insert({
          name: itemData.item_name,
          reference: itemData.item_reference,
          category: itemData.category || 'Général',
          quantity: 0,
          min_threshold: 1,
          unit: itemData.unit || 'pièce',
          location: `Reçu de ${shipment.source_base?.name || 'expédition'}`,
          base_id: activeBaseId,
        })
        .select()
        .single();

      if (createError) throw createError;

      return newItem;
    } catch (error) {
      console.error('Erreur création article:', error);
      return null;
    }
  };

  const openCreateOrReject = (code: string) => {
    if (!canCreateArticles) {
      toast({
        title: 'Article inconnu du catalogue',
        description: `Aucune référence ne correspond à « ${code} ». Demandez sa création à une personne autorisée.`,
        variant: 'destructive'
      });
      return;
    }
    setCodeToCreate(code);
    setIsCreateDialogOpen(true);
  };

  const queueOperation = (code: string, operation: 'add' | 'remove', stockItem: any, matchLabel: string) => {
    setScannedCode('');
    setCurrentOperation(operation);
    const newOperation: ScannedOperation = {
      id: Date.now(),
      code,
      timestamp: new Date().toISOString(),
      operation,
      quantity: 1,
      stockItem,
      status: 'pending',
      matchLabel,
      movementId: crypto.randomUUID()
    };
    setOperations(prev => [newOperation, ...prev.slice(0, 9)]);
    toast({
      title: 'Article reconnu',
      description: `${stockItem.name} (${matchLabel}) - Stock: ${stockItem.quantity}`,
    });
  };

  const processScannedCode = async (code: string, operation: 'add' | 'remove', skipShipmentDetection = false) => {
    const trimmedCode = code.trim();
    if (!trimmedCode) return;

    // Only an article that is alone in carrying exactly this code is selected automatically.
    const match = matchStockItemsByCode(stockItems, trimmedCode);
    const uniqueMatch = match.status === 'unique' ? match.candidates[0] : null;

    // Incoming shipment: exact reference only, never a fragment of a name or code.
    if (operation === 'add' && !skipShipmentDetection) {
      const references = Array.from(new Set([trimmedCode, uniqueMatch?.item.reference].filter(Boolean))) as string[];
      const shipment = await detectShipmentForItem(references);
      if (shipment) {
        setDetectedShipment(shipment);
        setCurrentScannedItem({
          reference: shipment.item_reference,
          name: shipment.item_name || uniqueMatch?.item.name || shipment.name,
          code: trimmedCode,
          operation,
        });
        setShowShipmentDialog(true);
        return; // Pause le workflow normal
      }
    }

    if (uniqueMatch) {
      queueOperation(trimmedCode, operation, uniqueMatch.item, CODE_MATCH_REASON_LABELS[uniqueMatch.reason]);
      return;
    }

    if (match.status === 'ambiguous') {
      setMatchChoice({ code: trimmedCode, operation, exact: match.exact, candidates: match.candidates });
      return;
    }

    openCreateOrReject(trimmedCode);
  };

  const handleManualCode = () => {
    if (!scannedCode.trim() || !currentOperation) return;
    processScannedCode(scannedCode, currentOperation);
    setScannedCode('');
  };

  const handleItemSelect = (item: any) => {
    if (!currentOperation) return;
    
    const newOperation: ScannedOperation = {
      id: Date.now(),
      code: item.reference || item.name,
      timestamp: new Date().toISOString(),
      operation: currentOperation,
      quantity: 1,
      stockItem: item,
      status: 'pending',
      movementId: crypto.randomUUID()
    };
    
    setOperations(prev => [newOperation, ...prev.slice(0, 9)]);
    setScannedCode('');
    
    toast({
      title: 'Article sélectionné',
      description: `${item.name} - Stock: ${item.quantity}`,
    });
  };

  const executeOperation = async (operationId: number) => {
    const operation = operations.find(op => op.id === operationId);
    if (!operation) return;

    try {
      const newQuantity = operation.operation === 'add' 
        ? operation.stockItem.quantity + operation.quantity
        : operation.stockItem.quantity - operation.quantity;

      if (newQuantity < 0) {
        toast({
          title: 'Erreur',
          description: 'Quantité insuffisante en stock',
          variant: 'destructive'
        });
        return;
      }

      console.log('🔄 Mise à jour du stock...', {
        itemId: operation.stockItem.id,
        currentQuantity: operation.stockItem.quantity,
        changeQuantity: operation.quantity,
        newQuantity: newQuantity,
        operation: operation.operation
      });

      // One database operation updates the base stock and its history together.
      const { data: savedItem, error } = await (supabase as any).rpc('adjust_catalog_stock', {
        p_product_id: operation.stockItem.productId,
        p_base_id: activeBaseId,
        p_delta: operation.operation === 'add' ? operation.quantity : -operation.quantity,
        p_location: '',
        p_scan_event_id: operation.movementId,
      });

      if (error) throw error;
      const savedStockItemId = (savedItem as { id?: string } | null)?.id || operation.stockItem.id;

      setOperations(prev => 
        prev.map(op => 
          op.id === operationId 
            ? { ...op, status: 'completed' as const }
            : op
        )
      );

      if (onRefreshStock) {
        onRefreshStock();
      } else {
        queryClient.invalidateQueries({ queryKey: ['stock'] });
      }

      toast({
        title: 'Stock mis à jour',
        description: `${operation.stockItem.name}: ${operation.operation === 'add' ? '+' : '-'}${operation.quantity}`,
      });

      // Vérifier si c'est un article d'expédition à réceptionner automatiquement
      if (operation.operation === 'add') {
        try {
          const { data: shipmentReceptionResult, error: shipmentError } = await supabase
            .rpc('handle_shipment_item_reception', {
              item_sku: operation.code,
              destination_base_id: activeBaseId,
              received_by_user_id: user?.id
            });

          if (!shipmentError && shipmentReceptionResult) {
            const result = shipmentReceptionResult as { success?: boolean; message?: string };
            if (result.success) {
              toast({
                title: '📦 Article d\'expédition reçu automatiquement',
                description: result.message || 'Article marqué comme reçu dans l\'expédition',
              });
            }
          }
        } catch (shipmentError) {
          console.log('No shipment item found for this scan, continuing with normal flow');
        }
      }

      // Proposer de lier à une commande si c'est une entrée de stock
      if (operation.operation === 'add') {
        setPendingLinkOperation(operation);
        setIsOrderLinkDialogOpen(true);
      }

      // Si c'est une sortie de stock, ouvrir le dialog de traçabilité
      if (operation.operation === 'remove') {
        setMovementData({
          stockItem: {
            id: savedStockItemId,
            name: operation.stockItem.name,
            quantity: newQuantity
          },
          removedQuantity: operation.quantity
        });
        setShowMovementDialog(true);
      }

    } catch (error) {
      console.error('Erreur:', error);
      setOperations(prev => 
        prev.map(op => 
          op.id === operationId 
            ? { ...op, status: 'error' as const }
            : op
        )
      );
      
      toast({
        title: 'Erreur',
        description: error instanceof Error ? error.message : (error as { message?: string })?.message || 'Impossible de mettre à jour le stock',
        variant: 'destructive'
      });
    }
  };

  const updateOperationQuantity = (operationId: number, quantity: number) => {
    if (quantity < 1) return;
    setOperations(prev => 
      prev.map(op => 
        op.id === operationId 
          ? { ...op, quantity }
          : op
      )
    );
  };

  const handleItemCreated = () => {
    // Actualiser les données de stock après création
    if (onRefreshStock) {
      onRefreshStock();
    } else {
      queryClient.invalidateQueries({ queryKey: ['stock'] });
    }
    setCodeToCreate('');
    setIsCreateDialogOpen(false);
  };

  const canManageStock = ['direction', 'chef_base', 'technicien', 'administratif'].includes(user?.role || '');

  // Debug logs pour vérifier les permissions
  console.log('StockScanner - User data:', { 
    user: user, 
    role: user?.role, 
    canManageStock: canManageStock 
  });

  if (!canManageStock) {
    console.log('StockScanner - Access denied, user cannot manage stock');
    return (
      <div className="text-center p-4">
        <p className="text-muted-foreground">
          Accès non autorisé. Contactez votre administrateur.
        </p>
        <p className="text-sm text-muted-foreground mt-2">
          Rôle requis: direction, administratif, chef de base ou technicien
        </p>
        {user && (
          <p className="text-xs text-muted-foreground mt-1">
            Votre rôle: {user.role || 'non défini'}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Actions de scan */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base sm:text-lg text-green-700">
              <Plus className="h-4 w-4 sm:h-5 sm:w-5" />
              Entrée Stock
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Button 
              onClick={() => startScan('add')} 
              disabled={isScanning}
              className="w-full bg-green-600 hover:bg-green-700 text-sm"
              size="sm"
            >
              <Camera className="h-3 w-3 sm:h-4 sm:w-4 mr-2" />
              Scanner pour ajouter
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base sm:text-lg text-red-700">
              <Minus className="h-4 w-4 sm:h-5 sm:w-5" />
              Sortie Stock
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Button 
              onClick={() => startScan('remove')} 
              disabled={isScanning}
              className="w-full bg-red-600 hover:bg-red-700 text-sm"
              size="sm"
            >
              <Camera className="h-3 w-3 sm:h-4 sm:w-4 mr-2" />
              Scanner pour retirer
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* Saisie manuelle */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base sm:text-lg">
            <QrCode className="h-4 w-4 sm:h-5 sm:w-5" />
            Saisie Manuelle
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-2">
            <StockItemAutocomplete
              stockItems={stockItems}
              value={scannedCode}
              onChange={setScannedCode}
              onSelect={handleItemSelect}
              placeholder="Rechercher un article ou saisir un code..."
              className="text-sm"
            />
            <div className="flex gap-2">
              <Button 
                onClick={() => setCurrentOperation('add')}
                variant={currentOperation === 'add' ? 'default' : 'outline'}
                size="sm"
                className="flex-1"
              >
                <Plus className="h-4 w-4 mr-2" />
                Ajouter
              </Button>
              <Button 
                onClick={() => setCurrentOperation('remove')}
                variant={currentOperation === 'remove' ? 'default' : 'outline'}
                size="sm"
                className="flex-1"
              >
                <Minus className="h-4 w-4 mr-2" />
                Retirer
              </Button>
            </div>
          </div>
          <Button 
            onClick={handleManualCode} 
            disabled={!scannedCode.trim() || !currentOperation}
            className="w-full text-sm"
            size="sm"
          >
            <Scan className="h-3 w-3 sm:h-4 sm:w-4 mr-2" />
            Valider la saisie manuelle
          </Button>
        </CardContent>
      </Card>

      {/* Opérations en attente */}
      {operations.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base sm:text-lg">
              <Package className="h-4 w-4 sm:h-5 sm:w-5" />
              Opérations en cours ({operations.filter(op => op.status === 'pending').length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {operations.map((operation) => (
                <div key={operation.id} className="flex flex-col xs:flex-row xs:items-center justify-between gap-2 p-3 border rounded-lg">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 mb-2">
                      {operation.operation === 'add' ? (
                        <Plus className="h-3 w-3 text-green-600" />
                      ) : (
                        <Minus className="h-3 w-3 text-red-600" />
                      )}
                      <span className="font-medium text-sm truncate">
                        {operation.stockItem.name}
                      </span>
                      {operation.isImported && (
                        <Badge variant="secondary" className="text-xs flex items-center gap-1">
                          <Download className="h-2 w-2" />
                          Importé
                        </Badge>
                      )}
                      <Badge 
                        variant={operation.status === 'completed' ? 'default' : 
                                operation.status === 'error' ? 'destructive' : 'secondary'}
                        className="text-xs"
                      >
                        {operation.status === 'completed' ? 'Terminé' : 
                         operation.status === 'error' ? 'Erreur' : 'En attente'}
                      </Badge>
                    </div>
                    
                    <p className="text-xs text-muted-foreground">
                      Stock actuel: {operation.stockItem.quantity} • Code: {operation.code}
                      {operation.sourceBase && ` • Importé de: ${operation.sourceBase}`}
                    </p>
                    <p className="text-xs text-muted-foreground break-words">
                      {[
                        operation.stockItem.reference && `Réf : ${operation.stockItem.reference}`,
                        operation.stockItem.supplierReference && `Réf fournisseur : ${operation.stockItem.supplierReference}`,
                        (operation.stockItem.barcode || operation.stockItem.catalogBarcode) && `Code-barres : ${operation.stockItem.barcode || operation.stockItem.catalogBarcode}`,
                      ].filter(Boolean).join(' • ')}
                    </p>
                    {operation.matchLabel && (
                      <p className="text-xs font-medium mt-1">Reconnu par : {operation.matchLabel}</p>
                    )}
                  </div>
                  
                  {operation.status === 'pending' && (
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <Input
                        type="number"
                        min="1"
                        value={operation.quantity}
                        onChange={(e) => updateOperationQuantity(operation.id, parseInt(e.target.value) || 1)}
                        className="w-16 h-8 text-xs"
                      />
                      <Button 
                        onClick={() => executeOperation(operation.id)}
                        size="sm"
                        className="h-8 px-3 text-xs"
                      >
                        <Check className="h-3 w-3" />
                      </Button>
                      <Button 
                        onClick={() => setOperations(prev => prev.filter(op => op.id !== operation.id))}
                        variant="outline"
                        size="sm"
                        className="h-8 px-3 text-xs"
                      >
                        <X className="h-3 w-3" />
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Dialog de création d'article */}
      <CreateStockItemFromScanner
        isOpen={isCreateDialogOpen}
        onClose={() => setIsCreateDialogOpen(false)}
        scannedCode={codeToCreate}
        onItemCreated={handleItemCreated}
      />

      {/* Dialog de liaison à une commande */}
      {pendingLinkOperation && (
        <OrderLinkDialog
          isOpen={isOrderLinkDialogOpen}
          onClose={() => {
            setIsOrderLinkDialogOpen(false);
            setPendingLinkOperation(null);
          }}
          stockItemId={pendingLinkOperation.stockItem.stockItemId || pendingLinkOperation.stockItem.id}
          stockItemName={pendingLinkOperation.stockItem.name}
          quantityReceived={pendingLinkOperation.quantity}
        />
      )}

      {/* Dialog de traçabilité des sorties de stock */}
      {showMovementDialog && movementData && (
        <StockMovementDialog
          isOpen={showMovementDialog}
          onClose={() => {
            setShowMovementDialog(false);
            setMovementData(null);
          }}
          stockItem={movementData.stockItem}
          removedQuantity={movementData.removedQuantity}
        />
      )}

      {/* Dialog de confirmation de réception d'expédition */}
      <ShipmentReceptionDialog
        open={showShipmentDialog}
        onOpenChange={setShowShipmentDialog}
        shipment={detectedShipment}
        scannedItem={currentScannedItem}
        onConfirmReception={async () => {
          if (detectedShipment && currentScannedItem) {
            await receiveScannedItem(currentScannedItem.reference, detectedShipment);
            setShowShipmentDialog(false);
            setDetectedShipment(null);
            setCurrentScannedItem(null);
          }
        }}
        onCancelReception={() => {
          // Continuer en mode stock normal, sans reproposer l'expédition
          if (currentScannedItem) {
            setShowShipmentDialog(false);
            setDetectedShipment(null);
            processScannedCode(currentScannedItem.code, currentScannedItem.operation, true);
            setCurrentScannedItem(null);
          }
        }}
      />

      {/* Choix de l'article quand le code ne désigne pas une seule fiche */}
      {matchChoice && (
        <ScanMatchChoiceDialog
          open
          code={matchChoice.code}
          exact={matchChoice.exact}
          candidates={matchChoice.candidates}
          onSelect={(candidate) => {
            queueOperation(
              matchChoice.code,
              matchChoice.operation,
              candidate.item,
              `${CODE_MATCH_REASON_LABELS[candidate.reason]}, choisi manuellement`,
            );
            setMatchChoice(null);
          }}
          onClose={() => setMatchChoice(null)}
          onCreate={canCreateArticles ? () => {
            const code = matchChoice.code;
            setMatchChoice(null);
            openCreateOrReject(code);
          } : undefined}
        />
      )}
    </div>
  );
}
