// Run every P0-03 check in its own Node process (fresh kernel per script) and collect rows.
// Usage: node --expose-gc scripts/run-all.mjs   (npm run check)
// Writes poc/P0-03/results.json. Browser check: npm run check --prefix ../browser
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pocRoot = resolve(here, '..');
const scripts = [
  '01-solids.mjs',
  '02-sketch-sweep-thread.mjs',
  '03-mesh-io.mjs',
  '04-refs-history-errors.mjs',
  '05-disposal-worker.mjs',
  '06-finalizer-repro.mjs',
  '07-escape-hatch.mjs',
  '08-csg-ir-params.mjs',
  '09-robustness.mjs',
];

const results = {};
let pass = 0;
let fail = 0;
for (const s of scripts) {
  const r = spawnSync(process.execPath, ['--expose-gc', resolve(here, s)], {
    cwd: pocRoot,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const lines = (r.stdout || '').split('\n').filter((l) => /^\[(PASS|FAIL)\]/.test(l));
  const rows = lines.map((l) => ({ pass: l.startsWith('[PASS]'), line: l.slice(0, 400) }));
  pass += rows.filter((x) => x.pass).length;
  fail += rows.filter((x) => !x.pass).length;
  results[s] = { exitCode: r.status, rows, stderrTail: (r.stderr || '').slice(-400) };
  console.log(`${s}: exit ${r.status}, ${rows.filter((x) => x.pass).length} pass, ${rows.filter((x) => !x.pass).length} fail`);
}
writeFileSync(resolve(pocRoot, 'results.json'), JSON.stringify({ generated: new Date().toISOString(), pass, fail, results }, null, 2));
console.log(`TOTAL pass=${pass} fail=${fail} (see results.json; FAIL rows include the recorded brepjs defects)`);
