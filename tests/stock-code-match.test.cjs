const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const ts = require('typescript');
const src = ts.transpileModule(fs.readFileSync('src/lib/stockCodeMatch.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
const m = { exports: {} }; new Function('module','exports',src)(m, m.exports);
const { matchStockItemsByCode, isAcceptableScanCode, escapeLikePattern } = m.exports;

const items = [
  { name: 'Douchette de pont', reference: 'DP/01 A', barcode: 'STK-2026-123' },
  { name: 'Filtre', reference: 'STK', barcode: null },
  { name: 'Ampoule LED 12V 10W', reference: 'AMP-12V-10', barcode: '3303200011', supplierReference: 'OSR-7506' },
  { name: 'Batterie 12V 100Ah', reference: 'BAT-12V-100', barcode: '', catalogBarcode: '4005176891' },
  { name: 'Cadenas inox (ancienne fiche)', reference: 'CAD-INOX', barcode: '111' },
  { name: 'Lot 5 cadenas inox', reference: 'CAD-INOX', barcode: '222' },
];
const names = (r) => r.candidates.map((c) => c.item.name);

test('label barcode selects the single article carrying it', () => {
  const r = matchStockItemsByCode(items, ' stk-2026-123 ');
  assert.equal(r.status, 'unique');
  assert.equal(r.candidates[0].item.name, 'Douchette de pont');
  assert.equal(r.candidates[0].reason, 'barcode');
});

test('reference with space and slash is accepted and selected', () => {
  assert.ok(isAcceptableScanCode('DP/01 A'));
  const r = matchStockItemsByCode(items, 'DP/01 A');
  assert.equal(r.status, 'unique');
  assert.equal(r.candidates[0].reason, 'reference');
});

test('catalog barcode and supplier reference select automatically', () => {
  const catalog = matchStockItemsByCode(items, '4005176891');
  assert.deepEqual([catalog.status, catalog.candidates[0].reason, names(catalog)[0]], ['unique', 'catalog_barcode', 'Batterie 12V 100Ah']);
  const supplier = matchStockItemsByCode(items, 'osr-7506');
  assert.deepEqual([supplier.status, supplier.candidates[0].reason, names(supplier)[0]], ['unique', 'supplier_reference', 'Ampoule LED 12V 10W']);
});

test('a partial code never selects an article by itself', () => {
  const twelveVolts = matchStockItemsByCode(items, '12V');
  assert.equal(twelveVolts.status, 'ambiguous');
  assert.equal(twelveVolts.exact, false);
  assert.deepEqual(names(twelveVolts), ['Ampoule LED 12V 10W', 'Batterie 12V 100Ah']);
  // Even a single partial candidate must be confirmed by the user.
  const fragment = matchStockItemsByCode(items, '33032');
  assert.equal(fragment.status, 'ambiguous');
  assert.deepEqual(names(fragment), ['Ampoule LED 12V 10W']);
});

test('a code shared by several articles asks the user to choose', () => {
  const r = matchStockItemsByCode(items, 'CAD-INOX');
  assert.equal(r.status, 'ambiguous');
  assert.equal(r.exact, true);
  assert.deepEqual(names(r), ['Cadenas inox (ancienne fiche)', 'Lot 5 cadenas inox']);
});

test('unknown code finds nothing', () => {
  assert.deepEqual(matchStockItemsByCode(items, 'ZZZ-999'), { status: 'none', exact: false, candidates: [] });
});

test('scanned codes are compared literally in shipment lookups', () => {
  assert.equal(escapeLikePattern('AB_1%'), 'AB\\_1\\%');
});
