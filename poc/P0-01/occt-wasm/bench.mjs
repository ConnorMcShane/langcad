// P0-01 candidate: occt-wasm (npm, facade over OCCT). Runs the shared pipeline in Node.
import { OcctKernel } from 'occt-wasm';
import { gzipSync, brotliCompressSync, constants as zc } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { EXPECTED, relErr, meshVolume, timeIt, report, HOLE_R, FILLET_R, CHAMFER_D, L, W, H } from '../shared/analytic.mjs';
// Run: npm run bench (from this folder). Prints a JSON report and exits non-zero on any failed check.

const pkgDir = new URL('./node_modules/occt-wasm/dist/', import.meta.url);
const wasmBytes = readFileSync(new URL('occt-wasm.wasm', pkgDir));
const jsBytes = readFileSync(new URL('occt-wasm.js', pkgDir));

const rows = [];
const check = (check, actual, expected, tol) => {
  const e = relErr(actual, expected);
  rows.push({ check, actual, expected, relErr: +e.toExponential(3), pass: e <= tol });
};

// Cold WASM load, measured in its own kernel instance.
const tInit = performance.now();
const k = await OcctKernel.init();
const wasmLoadMs = performance.now() - tInit;

// Edge selection by bounding box (no kernel-internal ids are persisted).
const edgesOf = (s) => k.getSubShapes(s, 'edge');
const bbox = (s) => k.getBoundingBox(s);
const isVerticalOuterEdge = (e) => {
  const b = bbox(e);
  const onCorner = [0, L].includes(+b.xmin.toFixed(6)) && [0, W].includes(+b.ymin.toFixed(6));
  return onCorner && Math.abs(b.xmax - b.xmin) < 1e-6 && Math.abs(b.ymax - b.ymin) < 1e-6 && Math.abs(b.zmax - b.zmin - H) < 1e-6;
};
const isTopHoleRim = (e) => {
  const b = bbox(e);
  return Math.abs(b.zmin - H) < 1e-6 && Math.abs(b.zmax - H) < 1e-6 &&
    Math.abs((b.xmax - b.xmin) - 2 * HOLE_R) < 1e-6 && Math.abs((b.xmin + b.xmax) / 2 - L / 2) < 1e-6;
};

async function pipeline(timed) {
  const times = {};
  const t = async (name, fn) => {
    const r = timed ? await timeIt(fn, 5) : { cold: null, median: null, value: await fn() };
    times[name] = { cold: r.cold ?? null, median: r.median ?? null };
    return r.value;
  };
  const mark = k.checkpoint();

  const box = await t('makeBox', () => k.makeBox(L, W, H));
  const cyl0 = await t('makeCylinder', () => k.makeCylinder(HOLE_R, H + 2));
  const cyl = k.translate(cyl0, L / 2, W / 2, -1);
  // Booleans return a compound even for one solid; unwrap so fillet/chamfer get a TopoDS_Solid.
  const unwrap = (s) => (k.isSolid(s) ? s : k.getSubShapes(s, 'solid')[0]);
  const cut = unwrap(await t('cut (boolean)', () => k.cut(box, cyl)));

  const outer = edgesOf(cut).filter(isVerticalOuterEdge);
  if (outer.length !== 4) throw new Error(`expected 4 outer vertical edges, got ${outer.length}`);
  const filleted = await t('fillet 4 edges', () => k.fillet(cut, outer, FILLET_R));

  const rim = edgesOf(filleted).filter(isTopHoleRim);
  if (rim.length !== 1) throw new Error(`expected 1 top hole rim edge, got ${rim.length}`);
  const chamfered = await t('chamfer rim', () => k.chamfer(filleted, rim, CHAMFER_D));

  const mesh = await t('tessellate (0.01)', () => k.tessellate(chamfered, { linearDeflection: 0.01, angularDeflection: 0.2 }));
  const step = await t('exportStep', () => k.exportStep(chamfered));
  const reimported = unwrap(await t('importStep', () => k.importStep(step)));

  // Analytic volumes from the kernel's own mass properties.
  const vCut = k.getVolume(cut);
  const vFillet = k.getVolume(filleted);
  const vChamfer = k.getVolume(chamfered);
  const vReimport = k.getVolume(reimported);
  const bb = bbox(chamfered);

  if (timed) {
    check('volume after cut', vCut, EXPECTED.volumeAfterCut, 1e-6);
    check('volume after fillet', vFillet, EXPECTED.volumeAfterFillet, 1e-6);
    check('volume after chamfer', vChamfer, EXPECTED.volumeAfterChamfer, 1e-6);
    check('bbox x', bb.xmax - bb.xmin, L, 1e-9);
    check('bbox y', bb.ymax - bb.ymin, W, 1e-9);
    check('bbox z', bb.zmax - bb.zmin, H, 1e-9);
    check('STEP re-import volume', vReimport, vChamfer, 1e-6);
    check('mesh volume vs analytic (tessellated)', meshVolume(mesh.positions, mesh.indices), EXPECTED.volumeAfterChamfer, 5e-3);
  }

  const meta = {
    mesh: { vertexCount: mesh.vertexCount, triangleCount: mesh.triangleCount },
    stepBytes: step.length,
    faces: k.subShapeCount(chamfered, 'face'),
    edges: k.subShapeCount(chamfered, 'edge'),
    valid: k.isValid(chamfered),
    stepHasHeaderSchema: /ISO-10303-21/.test(step),
  };

  // Memory: release everything from this pipeline run in one step.
  k.releaseSince(mark);
  return { times, meta, vCut, vFillet, vChamfer, vReimport };
}

// Warm, timed run (first call inside pipeline is the cold per-op measure).
const r = await pipeline(true);
const mod = k.getRawModule();
const heapBytes = mod.HEAPU8 ? mod.HEAPU8.byteLength : null;
const mem = { heapU8Bytes: heapBytes, rss: process.memoryUsage().rss };
k.releaseAll();
k[Symbol.dispose]();

const sizes = {
  wasmBytes: wasmBytes.length,
  wasmGzip: gzipSync(wasmBytes, { level: 9 }).length,
  wasmBrotli: brotliCompressSync(wasmBytes, { params: { [zc.BROTLI_PARAM_QUALITY]: 11 } }).length,
  jsBytes: jsBytes.length,
  jsBrotli: brotliCompressSync(jsBytes, { params: { [zc.BROTLI_PARAM_QUALITY]: 11 } }).length,
};

rows.unshift({ check: 'wasm load (OcctKernel.init, cold, ms)', actual: +wasmLoadMs.toFixed(1), pass: true });
const ok = report('occt-wasm@5.27.0', rows);
console.log(JSON.stringify({ wasmLoadMs: +wasmLoadMs.toFixed(1), timesMs: r.times, meta: r.meta, sizes, mem }, null, 2));
process.exitCode = ok ? 0 : 1;
