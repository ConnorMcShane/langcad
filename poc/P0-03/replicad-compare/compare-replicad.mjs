// P0-03 comparison: replicad (MIT) with its OpenCascade.js build (LGPL-2.1-only).
// Same analytic checks as the brepjs scripts, for a side-by-side in the report.
import opencascade from 'replicad-opencascadejs';
import {
  setOC,
  makeBox,
  makeCylinder,
  measureVolume,
  importSTEP,
  drawRoundedRectangle,
} from 'replicad';
import { performance } from 'node:perf_hooks';

const t0 = performance.now();
const OC = await opencascade();
setOC(OC);
const initMs = performance.now() - t0;

const PI = Math.PI;
const rows = [];
const report = (name, pass, detail) => {
  rows.push({ name, pass, ...detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] replicad / ${name} ${JSON.stringify(detail)}`);
};
function timed(fn, reps = 5) {
  const samples = [];
  let v;
  for (let i = 0; i < reps; i++) {
    const s = performance.now();
    v = fn();
    samples.push(performance.now() - s);
  }
  const sorted = [...samples].sort((a, b) => a - b);
  return { value: v, coldMs: samples[0], medianMs: sorted[Math.floor(sorted.length / 2)] };
}
const relErr = (m, a) => (Math.abs(m - a) / Math.abs(a)) * 100;

report('init (wasm load)', true, { ms: initMs });

// Box minus cylinder: box 40x20x10 from (0,0,0); cylinder r=5 at (20,10,-5) height 30.
const cut = timed(() => makeBox([0, 0, 0], [40, 20, 10]).cut(makeCylinder(5, 30, [20, 10, -5], [0, 0, 1])));
const cutVol = measureVolume(cut.value);
const cutAna = 8000 - PI * 25 * 10;
report('box minus cylinder volume', relErr(cutVol, cutAna) < 0.01, { measured: cutVol, analytic: cutAna, coldMs: cut.coldMs, medianMs: cut.medianMs });

// Fillet four vertical edges r=2 (same analytic value as brepjs).
const fil = timed(() => makeBox([0, 0, 0], [40, 20, 10]).fillet(2, (e) => e.inDirection('Z')));
const filVol = measureVolume(fil.value);
const filAna = 8000 - 4 * (1 - PI / 4) * 4 * 10;
report('fillet 4 vertical edges r=2 volume', relErr(filVol, filAna) < 0.01, { measured: filVol, analytic: filAna, coldMs: fil.coldMs, medianMs: fil.medianMs });

// Chamfer four vertical edges d=2.
const cham = timed(() => makeBox([0, 0, 0], [40, 20, 10]).chamfer(2, (e) => e.inDirection('Z')));
const chamVol = measureVolume(cham.value);
report('chamfer 4 vertical edges d=2 volume', relErr(chamVol, 7920) < 0.01, { measured: chamVol, analytic: 7920, coldMs: cham.coldMs, medianMs: cham.medianMs });

// Sketch extrude with a rounded rectangle (r=0 is sharp) to compare the 2D path: 40x20 extrude 4.
const ext = timed(() => drawRoundedRectangle(40, 20, 0).sketchOnPlane('XY').extrude(4));
report('2D sketch extrude 40x20x4 volume', relErr(measureVolume(ext.value), 3200) < 0.01, { measured: measureVolume(ext.value), analytic: 3200, medianMs: ext.medianMs });

// STEP export and re-import round trip.
const step = timed(() => fil.value.blobSTEP(), 3);
const back = await importSTEP(step.value);
report('STEP round trip volume (filleted solid)', relErr(measureVolume(back), filVol) < 0.001, {
  measured: measureVolume(back),
  reference: filVol,
  stepBytes: step.value.size,
  exportMedianMs: step.medianMs,
});

// Thread operation: probe the public module rather than assert.
import * as replicadModule from 'replicad';
report('thread operation exported', typeof replicadModule.thread === 'function', {
  hasSketchHelix: typeof replicadModule.sketchHelix === 'function',
  hasMakeHelix: typeof replicadModule.makeHelix === 'function',
});

const failed = rows.filter((r) => !r.pass).length;
console.log(JSON.stringify({ total: rows.length, failed }));
