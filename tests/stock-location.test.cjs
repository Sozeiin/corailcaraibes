const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const source = fs.readFileSync('src/lib/stockLocationRules.ts', 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const moduleExports = {};
new Function('exports', compiled)(moduleExports);
const { buildStockLocation } = moduleExports;
const item = { id: 'stock-martinique', productId: 'product-unique', name: 'Douchette de pont', reference: 'DP-01', quantity: 12, baseId: 'martinique', unit: 'pièce', minThreshold: 2 };

test('adding another base preserves the unique product rather than duplicating its master', () => {
  const payload = buildStockLocation(item, 'product-unique', 'guadeloupe', 3, 'A2');
  assert.equal(payload.product_id, 'product-unique');
  assert.equal(payload.base_id, 'guadeloupe');
  assert.equal(payload.quantity, 3);
  assert.equal(payload.location, 'A2');
  assert.equal(item.quantity, 12);
  assert.equal(payload.id, undefined);
});

test('a missing product link cannot fall through to legacy product creation', () => {
  assert.throws(() => buildStockLocation(item, '', 'guadeloupe', 0, ''), /requises/);
});

test('an empty new location never copies the source stock quantity', () => {
  assert.equal(buildStockLocation(item, 'product-unique', 'guadeloupe', 0, '').quantity, 0);
});

test('only Direction can modify or delete article records', () => {
  const permissionSource = fs.readFileSync('src/lib/stockPermissions.ts', 'utf8');
  const permissionCompiled = ts.transpileModule(permissionSource, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const permissions = {};
  new Function('exports', permissionCompiled)(permissions);
  assert.equal(permissions.canManageStockArticles('direction'), true);
  for (const role of ['administratif', 'chef_base', 'technicien', 'super_admin', undefined]) {
    assert.equal(permissions.canManageStockArticles(role), false);
  }
});