const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const compiled = ts.transpileModule(fs.readFileSync('src/lib/baseScope.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const api = {};
new Function('exports', compiled)(api);
const { isBaseScopeReady, scopedBaseId, resolveWriteBaseId } = api;

test('Direction sees every base and needs no base of its own', () => {
  assert.equal(isBaseScopeReady({ role: 'direction', baseId: '' }), true);
  assert.equal(scopedBaseId({ role: 'direction', baseId: '' }), undefined);
  // même si un ancien rattachement traîne encore sur le profil
  assert.equal(scopedBaseId({ role: 'direction', baseId: 'martinique' }), undefined);
});

test('other roles stay limited to their own base', () => {
  for (const role of ['chef_base', 'technicien', 'administratif']) {
    assert.equal(scopedBaseId({ role, baseId: 'guadeloupe' }), 'guadeloupe');
    assert.equal(isBaseScopeReady({ role, baseId: 'guadeloupe' }), true);
    assert.equal(isBaseScopeReady({ role, baseId: '' }), false);
  }
  assert.equal(isBaseScopeReady(null), false);
});

test('a new record follows the base of its boat, never an empty value', () => {
  assert.equal(resolveWriteBaseId({ role: 'direction', baseId: '' }, 'guadeloupe'), 'guadeloupe');
  assert.equal(resolveWriteBaseId({ role: 'chef_base', baseId: 'martinique' }, null), 'martinique');
  assert.equal(resolveWriteBaseId({ role: 'direction', baseId: '' }, null), null);
});
