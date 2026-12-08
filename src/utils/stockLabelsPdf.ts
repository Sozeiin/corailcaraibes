import JsBarcode from 'jsbarcode';
import jsPDF from 'jspdf';
import {
  expandStockLabels,
  paginateStockLabels,
  StockLabel,
  StockLabelQuantities,
  STOCK_LABELS_PER_A4_PAGE,
} from '@/lib/stockLabels';

const PAGE_WIDTH = 210;
const PAGE_HEIGHT = 297;
const PAGE_MARGIN = 8;
const COLUMN_GAP = 4;
const ROW_GAP = 4;
const LABEL_WIDTH = (PAGE_WIDTH - PAGE_MARGIN * 2 - COLUMN_GAP) / 2;
const LABEL_HEIGHT = (PAGE_HEIGHT - PAGE_MARGIN * 2 - ROW_GAP * 3) / 4;

function drawWrappedName(
  context: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
) {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let currentLine = '';

  words.forEach((word) => {
    const candidate = currentLine ? `${currentLine} ${word}` : word;
    if (context.measureText(candidate).width <= maxWidth || !currentLine) {
      currentLine = candidate;
    } else {
      lines.push(currentLine);
      currentLine = word;
    }
  });
  if (currentLine) lines.push(currentLine);

  const visibleLines = lines.slice(0, maxLines);
  if (lines.length > maxLines) {
    let lastLine = visibleLines[maxLines - 1];
    while (lastLine.length > 1 && context.measureText(`${lastLine}…`).width > maxWidth) {
      lastLine = lastLine.slice(0, -1);
    }
    visibleLines[maxLines - 1] = `${lastLine}…`;
  }

  visibleLines.forEach((line, index) => context.fillText(line, 564, 52 + index * 40));
}

function createLabelImage(label: StockLabel): string {
  const canvas = document.createElement('canvas');
  canvas.width = 1128;
  canvas.height = 798;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Impossible de préparer les étiquettes.');

  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.strokeStyle = '#c8c8c8';
  context.lineWidth = 2;
  context.strokeRect(1, 1, canvas.width - 2, canvas.height - 2);

  context.fillStyle = '#000000';
  context.textAlign = 'center';
  context.font = 'bold 32px Arial';
  drawWrappedName(context, label.name, 1020, 2);

  context.font = '22px Arial';
  const reference = label.reference?.trim();
  const supplierReference = label.supplierReference?.trim();
  context.fillText(reference ? `Réf. interne : ${reference}` : 'Aucune référence interne', 564, 154);
  if (supplierReference) {
    context.fillText(`Réf. fournisseur : ${supplierReference}`, 564, 188);
  }

  const barcodeCanvas = document.createElement('canvas');
  try {
    JsBarcode(barcodeCanvas, label.barcode, {
      format: 'CODE128',
      width: 2,
      height: 280,
      displayValue: false,
      margin: 0,
      background: '#ffffff',
      lineColor: '#000000',
    });
  } catch {
    throw new Error(`Le code de « ${label.name} » ne peut pas être encodé en CODE128.`);
  }

  const maxBarcodeWidth = 1000;
  const maxBarcodeHeight = 350;
  const scale = Math.min(
    maxBarcodeWidth / barcodeCanvas.width,
    maxBarcodeHeight / barcodeCanvas.height,
  );
  const barcodeWidth = barcodeCanvas.width * scale;
  const barcodeHeight = barcodeCanvas.height * scale;
  context.drawImage(
    barcodeCanvas,
    (canvas.width - barcodeWidth) / 2,
    230,
    barcodeWidth,
    barcodeHeight,
  );

  context.font = '26px monospace';
  context.fillText(label.barcode, 564, 680);

  return canvas.toDataURL('image/png');
}

export function downloadStockLabelsPdf(
  labels: StockLabel[],
  quantities: StockLabelQuantities,
): { labelCount: number; pageCount: number; fileName: string } {
  const expandedLabels = expandStockLabels(labels, quantities);
  if (expandedLabels.length === 0) throw new Error('Sélectionnez au moins une référence.');
  if (expandedLabels.some((label) => !label.barcode.trim())) {
    throw new Error('Chaque étiquette doit avoir un code-barres ou une référence.');
  }

  const pages = paginateStockLabels(expandedLabels);
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  const imageCache = new Map<string, string>();

  pages.forEach((pageLabels, pageIndex) => {
    if (pageIndex > 0) pdf.addPage();
    pageLabels.forEach((label, slotIndex) => {
      const column = slotIndex % 2;
      const row = Math.floor(slotIndex / 2);
      const x = PAGE_MARGIN + column * (LABEL_WIDTH + COLUMN_GAP);
      const y = PAGE_MARGIN + row * (LABEL_HEIGHT + ROW_GAP);
      let image = imageCache.get(label.id);
      if (!image) {
        image = createLabelImage(label);
        imageCache.set(label.id, image);
      }
      pdf.addImage(image, 'PNG', x, y, LABEL_WIDTH, LABEL_HEIGHT, undefined, 'FAST');
    });
  });

  const fileName = 'etiquettes-stock-8-par-page.pdf';
  pdf.save(fileName);
  return { labelCount: expandedLabels.length, pageCount: pages.length, fileName };
}

export { STOCK_LABELS_PER_A4_PAGE };
