const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
function load(path) {
  const exports = {};
  const compiled = ts.transpileModule(fs.readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function('exports', 'require', compiled)(exports, require);
  return exports;
}
const { getInterventionProblemItems: problems } = load('src/utils/checklistInterventions.ts');
const items = [{ id: 'a', status: 'needs_repair' }, { id: 'b', status: 'ok' }, { id: 'c', status: 'needs_repair' }, { id: 'd', status: 'not_checked' }];
test('check-in never creates interventions, even with problems', () => {
  assert.deepEqual(problems('checkin', items), []);
});
test('check-out creates one intervention per negative point', () => {
  assert.deepEqual(problems('checkout', items).map(i => i.id), ['a', 'c']);
});
