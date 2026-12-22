const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
function load(path) {
  const exports = {};
  const compiled = ts.transpileModule(fs.readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function('exports', 'require', compiled)(exports, name => name === './engineComponentOrder' ? load('src/utils/engineComponentOrder.ts') : require(name));
  return exports;
}
const { buildChecklistEngineReadings: readings, buildEngineHoursSnapshot: snapshot, recoverCommentHours: recover } = load('src/utils/checklistEngineHours.ts');
const catalog = [{ id: 'p', component_name: 'Yanmar', component_type: 'Moteur bâbord', current_engine_hours: 9999 }, { id: 's', component_name: 'Moteur', component_type: 'Moteur tribord', current_engine_hours: 8888 }];
test('missing hours never use current equipment readings', () => {
  assert.deepEqual(readings(null, catalog, []).map(e => [e.hours, e.source]), [[null, 'missing'], [null, 'missing']]);
});
test('EXOCET unreadable comment produces an explicit unreadable status', () => {
  assert.deepEqual(readings(null, catalog, ['Heures non lisible']).map(e => e.source), ['unreadable', 'unreadable']);
});
test('HOKI explicit historical values are recovered by side', () => {
  assert.deepEqual(readings(null, catalog, ['1665 Bd 131 TB']).map(e => [e.hours, e.source]), [[1665, 'comment'], [131, 'comment']]);
});
test('partial snapshot remains authoritative and missing sides remain unknown', () => {
  const result = readings([{ component_id: 's', hours: 44 }], catalog, []);
  assert.deepEqual(result.map(e => e.hours), [null, 44]);
  assert.equal(readings([{ component_id: 'p', hours: 0 }], catalog, ['1665 Bd'])[0].hours, 0);
});
test('unlabelled and conflicting values are not guessed', () => {
  assert.equal(recover(['1665 131']).size, 0);
  assert.equal(recover(['100 Bd', '200 Bd']).size, 0);
  assert.equal(recover(['-100 Bd']).size, 0);
  assert.equal(readings(null, [...catalog, { id: 'p2', component_type: 'Moteur bâbord' }], ['100 Bd'])[0].hours, null);
});
test('explicit prefix labels, generator and decimal hours are accepted', () => {
  assert.deepEqual([...recover(['Bâbord : 1 665 h ; tribord : 131,5 h ; groupe électrogène : 1489 h'])], [[0, 1665], [1, 131.5], [2, 1489]]);
});
test('snapshot includes zero and the configured names, rejects unknown equipment', () => {
  assert.deepEqual(snapshot({ p: 0, s: undefined }, catalog), [{ component_id: 'p', component_name: 'Yanmar', component_type: 'Moteur bâbord', hours: 0 }]);
  assert.throws(() => snapshot({ unknown: 12 }, catalog), /Équipement introuvable/);
  assert.equal(snapshot({ p: NaN, s: -1 }, catalog).length, 0);
});