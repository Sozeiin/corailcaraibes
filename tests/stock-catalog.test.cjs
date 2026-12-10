const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const ts = require('typescript');
const src = ts.transpileModule(fs.readFileSync('src/lib/stockCatalog.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
const m = { exports: {} }; new Function('module','exports',src)(m, m.exports);
const { buildScannerCatalog } = m.exports;
const products = [
  { productId: 'p1', name: 'Douchette', reference: 'R1', category: '', unit: 'pièce', barcode: 'CAT-1', photoUrl: 'photo.jpg',
    levels: [{ id: 'mq', baseId: 'martinique', barcode: 'LOC-MQ', quantity: 4, minThreshold: 1 }, { id: 'gp', baseId: 'guadeloupe', quantity: 2, minThreshold: 0 }] },
  { productId: 'p2', name: 'Filtre', reference: 'R2', category: '', unit: 'pièce', barcode: 'CAT-2', levels: [] },
];
test('catalog articles appear on a base even without local stock', () => {
  const items = buildScannerCatalog(products, 'metropole');
  assert.equal(items.length, 2);
  assert.deepEqual(items.map((i) => [i.quantity, i.stockItemId]), [[0, null], [0, null]]);
});
test('quantity comes only from the active base', () => {
  const item = buildScannerCatalog(products, 'guadeloupe')[0];
  assert.equal(item.quantity, 2); assert.equal(item.stockItemId, 'gp');
});
test('catalog photo and barcode are kept for every base', () => {
  const item = buildScannerCatalog(products, 'martinique')[0];
  assert.equal(item.photoUrl, 'photo.jpg'); assert.equal(item.catalogBarcode, 'CAT-1'); assert.equal(item.barcode, 'LOC-MQ');
});
