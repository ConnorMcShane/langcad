// P0-01 candidate: replicad 1.2.2 (MIT, high-level API) on replicad-opencascadejs 1.2.1
// (single-threaded custom OCCT build, LGPL-2.1). Runs the shared pipeline in Node.
import initOC from 'replicad-opencascadejs';
import * as r from 'replicad';
import { readFileSync } from 'node:fs';
import { gzipSync, brotliCompressSync, constants as zc } from 'node:zlib';
import { EXPECTED, relErr, meshVolume, report, HOLE_R, FILLET_R, CHAMFER_D, L, W, H } from '../shared/analytic.mjs';

const rows = [];
const check = (name, actual, expected, tol) => {
  const e = relErr(actual, expected);
  rows.push({ check: name, actual, expected, relErr: +e.toExponential(3), pass: e <= tol });
};
const bounds = (s) => s.boundingBox.bounds;
const size = (s) => { const [[x0, y0, z0], [x1, y1, z1]] = bounds(s); return [x1 - x0, y1 - y0, z1 - z0]; };

// Cold init (module instantiation + setOC).
const tInit = performance.now();
const oc = await initOC();
r.setOC(oc);
const wasmLoadMs = performance.now() - tInit;

const pipelineTimes = [];
async function pipeline() {
  const t = {};
  const tm = async (name, fn) => { const s = performance.now(); const v = await fn(); t[name] = performance.now() - s; return v; };
  // replicad centres makeBaseBox on the XY origin; the hole is centred on the origin too.
  const box = await tm('makeBox', () => r.makeBaseBox(L, W, H));
  const cyl = await tm('makeCylinder', () => r.makeCylinder(HOLE_R, H + 2, [0, 0, -1], [0, 0, 1]));
  const cut = await tm('cut (boolean)', () => box.cut(cyl));
  // Select the four outer vertical edges by geometry (no persistent ids).
  const bb = (e) => e.boundingBox.bounds;
  const outer = cut.edges.filter((e) => {
    const [[x0, y0, z0], [x1, y1, z1]] = bb(e);
    return Math.abs(x1 - x0) < 1e-6 && Math.abs(y1 - y0) < 1e-6 && Math.abs(z1 - z0 - H) < 1e-6 &&
      Math.abs(Math.abs(x0) - L / 2) < 1e-6 && Math.abs(Math.abs(y0) - W / 2) < 1e-6;
  });
  if (outer.length !== 4) throw new Error(`expected 4 outer edges, got ${outer.length}`);
  const filleted = await tm('fillet 4 edges', () => cut.fillet(FILLET_R, (e) => e.inList(outer)));
  const rim = filleted.edges.filter((e) => {
    const [[x0, y0, z0], [x1, y1, z1]] = bb(e);
    return Math.abs(z0 - H) < 1e-6 && Math.abs(z1 - H) < 1e-6 && Math.abs((x1 - x0) - 2 * HOLE_R) < 1e-6;
  });
  if (rim.length < 1) throw new Error('no top hole rim edges found');
  const chamfered = await tm('chamfer rim', () => filleted.chamfer(CHAMFER_D, (e) => e.inList(rim)));
  const mesh = await tm('tessellate (0.01)', () => chamfered.mesh({ tolerance: 0.01, angularTolerance: 0.2 }));
  const blob = await tm('exportSTEP', async () => chamfered.blobSTEP());
  const text = await blob.text();
  const back = await tm('importSTEP', () => r.importSTEP(new Blob([text])));
  return { t, cut, filleted, chamfered, mesh, text, back };
}

// Run 6 times: first is cold, others warm. Keep the last run's results for checks.
let last;
for (let i = 0; i < 6; i++) {
  last = await pipeline();
  pipelineTimes.push(last.t);
}
const med = (k) => { const xs = pipelineTimes.slice(1).map((o) => o[k]).sort((a, b) => a - b); return xs[Math.floor(xs.length / 2)]; };
const timesMs = Object.fromEntries(Object.keys(pipelineTimes[0]).map((k) => [k, { cold: +pipelineTimes[0][k].toFixed(2), median: +med(k).toFixed(2) }]));

const vCut = r.measureVolume(last.cut);
const vFillet = r.measureVolume(last.filleted);
const vChamfer = r.measureVolume(last.chamfered);
const vBack = r.measureVolume(last.back);
check('volume after cut', vCut, EXPECTED.volumeAfterCut, 1e-6);
check('volume after fillet', vFillet, EXPECTED.volumeAfterFillet, 1e-6);
check('volume after chamfer', vChamfer, EXPECTED.volumeAfterChamfer, 1e-6);
const s = size(last.chamfered);
check('bbox x', s[0], L, 1e-9); check('bbox y', s[1], W, 1e-9); check('bbox z', s[2], H, 1e-9);
check('STEP re-import volume', vBack, vChamfer, 1e-6);
const vert = last.mesh.vertices, tri = last.mesh.triangles;
const pos = new Float32Array(vert), idx = new Uint32Array(tri);
check('mesh volume vs analytic (tessellated)', meshVolume(pos, idx), EXPECTED.volumeAfterChamfer, 5e-3);
rows.unshift({ check: 'wasm load (module init + setOC, cold, ms)', actual: +wasmLoadMs.toFixed(1), pass: true });

const wasmBytes = readFileSync(new URL('./node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url));
const jsBytes = readFileSync(new URL('./node_modules/replicad-opencascadejs/dist/replicad_single.js', import.meta.url));
const sizes = {
  wasmBytes: wasmBytes.length,
  wasmGzip: gzipSync(wasmBytes, { level: 9 }).length,
  wasmBrotli: brotliCompressSync(wasmBytes, { params: { [zc.BROTLI_PARAM_QUALITY]: 11 } }).length,
  jsBytes: jsBytes.length,
  replicadDistBytes: readFileSync(new URL('./node_modules/replicad/dist/replicad.js', import.meta.url)).length,
};
const mem = { wasmHeapBytes: oc.HEAPU8 ? oc.HEAPU8.byteLength : (oc.wasmMemory ? oc.wasmMemory.buffer.byteLength : null), rss: process.memoryUsage().rss };
const ok = report('replicad@1.2.2 + replicad-opencascadejs@1.2.1', rows);
console.log(JSON.stringify({ wasmLoadMs: +wasmLoadMs.toFixed(1), timesMs, mesh: { vertices: vert.length / 3, triangles: tri.length / 3 }, sizes, mem }, null, 2));
process.exitCode = ok ? 0 : 1;
