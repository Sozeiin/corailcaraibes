const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const compiled = ts.transpileModule(fs.readFileSync('src/utils/engineComponentOrder.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const api = {};
new Function('exports', compiled)(api);
const { getEngineDisplayName: label, sortEngineComponents: sort, getEngineComponentRank: rank } = api;

test('configured engine name is kept and the full side is added', () => {
  assert.equal(label({ component_name: 'Moteur Yanmar', component_type: 'Moteur bâbord' }), 'Moteur Yanmar — bâbord');
  assert.equal(label({ component_name: 'Moteur', component_type: 'Moteur tribord' }), 'Moteur tribord');
  assert.equal(label({ componentName: 'Diesel Volvo', componentType: 'Moteur tribord' }), 'Diesel Volvo — tribord');
});
test('explicit names are not duplicated and generator names are retained', () => {
  assert.equal(label({ name: 'Moteur bâbord', type: 'Moteur bâbord' }), 'Moteur bâbord');
  assert.equal(label({ name: 'Fisher Panda', type: 'Générateur' }), 'Fisher Panda — Génératrice');
  assert.equal(label({ name: 'Génératrice 15000i', type: 'Générateur' }), 'Génératrice 15000i');
  assert.equal(label({ name: 'Générateur', type: 'Générateur' }), 'Génératrice');
});
test('all lists sort port then starboard then generator without mutating input', () => {
  const input = [{ id: 'g', component_type: 'Générateur' }, { id: 's', component_type: 'Moteur tribord' }, { id: 'p', component_type: 'Moteur bâbord' }];
  assert.deepEqual(sort(input).map(x => x.id), ['p', 's', 'g']);
  assert.deepEqual(input.map(x => x.id), ['g', 's', 'p']);
  assert.deepEqual(sort(input.slice(0, 2)).map(x => x.id), ['s', 'g']);
});
test('starboard cannot be confused with port and type is authoritative', () => {
  assert.equal(rank('starboard engine'), 1);
  assert.equal(rank('support pompe'), 3);
  assert.equal(label({ name: 'Support moteur', type: 'Moteur tribord' }), 'Support moteur — tribord');
  assert.equal(label({ name: 'Engine', type: 'starboard engine' }), 'Moteur tribord');
});
test('historical hours keep their values but resolve the configured name by component ID', () => {
  const current = [{ id: 'p', component_name: 'Moteur Yanmar', component_type: 'Moteur bâbord' }, { id: 's', component_name: 'Moteur', component_type: 'Moteur tribord' }];
  const old = [{ component_id: 's', component_name: 'Moteur', hours: 3558 }, { component_id: 'p', component_name: 'Moteur', hours: 3517 }];
  assert.equal(label(old[1], current), 'Moteur Yanmar — bâbord');
  assert.deepEqual(sort(old, current).map(x => x.hours), [3517, 3558]);
  assert.equal(label({ component_id: 'deleted', component_name: 'Moteur ancien', component_type: 'Moteur tribord' }, current), 'Moteur ancien — tribord');
});
