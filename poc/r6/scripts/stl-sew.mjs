// R6-00: can a triangle mesh (STL/3MF) become a solid that booleans understand? Sew its faces, then solidify.
// Usage: node scripts/stl-sew.mjs <triangles-per-side nu> <nv> [tolerance]
import { initKernel, row } from './common.mjs';
import { torusMesh, binaryStl } from './gen-5mb.mjs';
const { kernel: k } = await initKernel();
const nu = Number(process.argv[2] ?? 72), nv = Number(process.argv[3] ?? 70), tol = Number(process.argv[4] ?? 1e-4);
const bytes = new Uint8Array(binaryStl(torusMesh(30, 10, nu, nv)));
let t0 = performance.now();
const comp = k.importStl(bytes);
const tImport = +(performance.now() - t0).toFixed(1);
const faces = k.getSubShapes(comp, 'face');
row({ probe: 'importStl', triangles: faces.length, ms: tImport });
for (const [label, fn] of [
  ['sewAndSolidify', () => k.sewAndSolidify(faces, tol)],
]) {
  try {
    t0 = performance.now();
    const solid = fn();
    const tMake = +(performance.now() - t0).toFixed(1);
    const nSolids = k.getSubShapes(solid, 'solid').length;
    const vol = k.getVolume(solid);
    const valid = k.isValid(solid);
    const exact = 2 * Math.PI ** 2 * 30 * 100;
    t0 = performance.now();
    const box = k.translate(k.makeBox(4, 4, 4), 28, -2, -2);
    const cut = k.cut(solid, box);
    const tCut = +(performance.now() - t0).toFixed(1);
    row({ probe: label, tol, ms: tMake, solids: nSolids, valid, volume: +vol.toFixed(2), torusExactVolume: +exact.toFixed(2), volumeErrPct: +(((vol - exact) / exact) * 100).toFixed(4), cutMs: tCut, cutVolumeDelta: +(k.getVolume(cut) - vol).toFixed(3), cutExpectedDelta: -64 });
  } catch (e) { row({ probe: label, tol, error: String(e.message ?? e) }); }
}
