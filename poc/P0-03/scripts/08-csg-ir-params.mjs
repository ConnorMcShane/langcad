// Parametric edits through the CSG intermediate representation (brepjs `csg` namespace).
// This is the only parameter-binding mechanism found in brepjs: named expression params
// evaluated against the active kernel, with subtree caching. It is not a feature history.
import { fileURLToPath } from 'node:url';
import { init, csg, measureVolume } from 'brepjs';
import { record, checkAnalytic } from './lib.mjs';

const SEC = 'csg-ir-params';
const PI = Math.PI;

export async function run() {
  await init();
  // Body: box(w, 20, 10) minus a cylinder r=5 through it, centred at (20,10).
  const body = csg.cut(
    csg.box(csg.param('w'), 20, 10),
    csg.translate(csg.cylinder(5, 30), [20, 10, -5])
  );
  const ev = new csg.Evaluator();
  const first = ev.evaluate(body, { w: 40 });
  record(SEC, 'CSG IR evaluates with named param w=40', first.ok === true, {
    error: first.ok ? undefined : first.error?.code,
  });
  const v1 = first.ok ? volumeOf(first.value) : NaN;
  checkAnalytic(SEC, 'CSG IR cut volume w=40 (8000-785.398 scale)', v1, 40 * 20 * 10 - PI * 25 * 10, 0.01);
  const s1 = ev.cacheStats();

  const second = ev.evaluate(body, { w: 60 });
  const v2 = second.ok ? volumeOf(second.value) : NaN;
  checkAnalytic(SEC, 'CSG IR re-evaluate w=60 (parametric edit)', v2, 60 * 20 * 10 - PI * 25 * 10, 0.01);
  const s2 = ev.cacheStats();
  record(SEC, 'CSG IR subtree cache reused on parametric edit', s2.hits > s1.hits, {
    before: s1,
    after: s2,
    note: 'cylinder subtree is independent of w, so it should hit the cache',
  });

  const json = csg.toJSON(body);
  record(SEC, 'CSG IR serialises to a JSON envelope', typeof json === 'object' && json !== null, {
    bytes: JSON.stringify(json).length,
  });
  ev[Symbol.dispose]?.();
  ev.dispose?.();
}

function volumeOf(shape) {
  const r = measureVolume(shape);
  return r.ok ? r.value : NaN;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await run();
}
