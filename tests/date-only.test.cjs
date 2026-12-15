const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

// Le fuseau doit être fixé avant le démarrage de Node : un sous-processus par fuseau.
const script = `
const fs = require('node:fs');
const ts = require('typescript');
const src = fs.readFileSync('src/lib/dateUtils.ts', 'utf8');
const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const exp = {};
new Function('exports', 'require', out)(exp, require);
const picked = new Date(2026, 11, 15); // 15/12/2026 choisi dans le calendrier (minuit local)
const shown = exp.parseDateOnly('2026-12-15');
console.log(JSON.stringify({
  saved: exp.toDateOnlyString(picked),
  shown: [shown.getFullYear(), shown.getMonth() + 1, shown.getDate()].join('-'),
  safe: exp.formatDateSafe('2026-12-15'),
  key: exp.toDayKey('2026-12-15'),
}));
`;

for (const tz of ['Europe/Paris', 'America/Martinique', 'America/Guadeloupe', 'UTC']) {
  test(`le 15/12/2026 reste le 15/12/2026 (${tz})`, () => {
    const r = JSON.parse(execFileSync(process.execPath, ['-e', script], { env: { ...process.env, TZ: tz } }).toString());
    assert.equal(r.saved, '2026-12-15');
    assert.equal(r.shown, '2026-12-15');
    assert.equal(r.safe, '15/12/2026');
    assert.equal(r.key, '2026-12-15');
  });
}
