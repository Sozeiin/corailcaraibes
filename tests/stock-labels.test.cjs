const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const source = fs.readFileSync('src/lib/stockLabels.ts', 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const moduleExports = {};
new Function('exports', compiled)(moduleExports);
const {
  createDefaultLabelQuantities,
  expandStockLabels,
  paginateStockLabels,
  STOCK_LABELS_PER_A4_PAGE,
} = moduleExports;

const labels = [
  { id: 'a', name: 'Douchette de pont', barcode: 'STK-A' },
  { id: 'b', name: 'Filtre à huile', barcode: 'STK-B' },
];

test('each selected reference starts with exactly one label', () => {
  assert.deepEqual(createDefaultLabelQuantities(labels), { a: 1, b: 1 });
  assert.equal(STOCK_LABELS_PER_A4_PAGE, 8);
});

test('quantities repeat the same reference consecutively on one page', () => {
  const expanded = expandStockLabels(labels, { a: 3, b: 2 });
  assert.deepEqual(expanded.map((label) => label.id), ['a', 'a', 'a', 'b', 'b']);
  assert.equal(paginateStockLabels(expanded).length, 1);
});

test('the ninth label flows onto a second A4 page without losing repetitions', () => {
  const expanded = expandStockLabels(labels, { a: 9, b: 1 });
  const pages = paginateStockLabels(expanded);
  assert.equal(pages.length, 2);
  assert.deepEqual(pages[0].map((label) => label.id), Array(8).fill('a'));
  assert.deepEqual(pages[1].map((label) => label.id), ['a', 'b']);
});
