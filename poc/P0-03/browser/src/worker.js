// Worker: brepjs + occt-wasm. The kernel is registered by hand, as the brepjs README
// describes, because brepjs.init() loads occt-wasm through a computed import() that a
// bundled browser build cannot resolve.
import { OcctKernel } from 'occt-wasm';
import {
  init,
  registerKernel,
  OcctWasmAdapter,
  box,
  cylinder,
  cut,
  fillet,
  edgeFinder,
  measureVolume,
  mesh,
  exportSTEP,
  importSTEP,
  getDisposalStats,
} from 'brepjs';

const report = { steps: {} };
const t = (name, fn) => {
  const t0 = performance.now();
  const v = fn();
  report.steps[name] = Math.round((performance.now() - t0) * 100) / 100;
  return v;
};

self.onmessage = async () => {
  try {
    // 1. Does brepjs's own init() work in this bundle?
    try {
      report.brepjsInit = await init();
    } catch (e) {
      report.brepjsInitError = String(e?.message ?? e).slice(0, 200);
    }

    // 2. Manual registration (README "manual setup").
    const t0 = performance.now();
    const kernel = await OcctKernel.init();
    registerKernel('occt-wasm', OcctWasmAdapter.fromKernel(kernel));
    report.kernelInitMs = Math.round(performance.now() - t0);

    // 3. Operations.
    const b = box(40, 20, 10);
    const c = cylinder(5, 30, { at: [20, 10, -5] });
    const cutRes = t('cut', () => cut(b, c));
    report.cutVolume = cutRes.ok ? measureVolume(cutRes.value).value : cutRes.error?.code;
    // Edges must come from the same solid they are applied to (arena handles are per shape).
    const bf = box(40, 20, 10);
    const edges = edgeFinder().inDirection('Z').findAll(bf);
    const filRes = t('fillet', () => fillet(bf, edges, 2));
    report.filletVolume = filRes.ok ? measureVolume(filRes.value).value : filRes.error?.code;
    const m = t('mesh', () => mesh(cutRes.value, { cache: false }));
    report.meshTriangles = m.triangles.length / 3;
    report.meshFaceGroups = m.faceGroups.length;

    // 4. STEP round trip.
    const blobRes = await (async () => exportSTEP(cutRes.value))();
    const blob = t('stepExport', () => blobRes.value);
    const back = await importSTEP(blob);
    report.stepRoundTripVolume = back.ok ? measureVolume(back.value).value : back.error?.code;

    report.disposal = getDisposalStats();
    self.postMessage({ ok: true, ...report });
  } catch (e) {
    self.postMessage({ ok: false, error: String(e?.stack ?? e).slice(0, 400), ...report });
  }
};
