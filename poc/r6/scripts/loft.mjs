// R6-00 experiment 1b: loft between two or more profiles. Run: npm run loft
import { initKernel, polyWire, rectWire, V, meshVolume, summary, row } from './common.mjs';
const { kernel: k } = await initKernel();
const MAXINT = 2147483647;

function median(xs) { const s = [...xs].sort((a, b) => a - b); return s[1]; }
function bench(build) {
  const times = []; let last;
  for (let i = 0; i < 3; i++) { const t0 = performance.now(); last = build(); times.push(performance.now() - t0); }
  return { result: last, ms: +median(times).toFixed(2) };
}
/** Rectangle section at height z: width w, depth d, centred on the z axis. */
const sec = (w, d, z) => rectWire(k, [0, 0, z], [1, 0, 0], [0, 1, 0], w, d);

function report(name, hand, build, extra = {}) {
  try {
    const { result, ms } = bench(build);
    const s = summary(k, result);
    const mv = +meshVolume(k.tessellate(result, 0.02, 0.1)).toFixed(3);
    row({ case: name, ms, ...s, meshVolume: mv, hand, errPct: hand ? +(((s.volume - hand) / hand) * 100).toFixed(4) : null, ...extra });
  } catch (e) { row({ case: name, error: String(e.message ?? e), code: e.code, hand, ...extra }); }
}

// L1: frustum, 40x20 at z=0 to 20x10 at z=30. Hand: h/3 (A0 + A1 + sqrt(A0 A1)) = 10*(800+200+400) = 14000.
{
  const w = () => [sec(40, 20, 0), sec(20, 10, 30)];
  report('frustum.ruled', 14000, () => k.loft(w(), true, true));
  report('frustum.smooth', 14000, () => k.loft(w(), true, false), { note: 'two sections: smooth and ruled should agree' });
}
// L2: three sections, 40x20 -> 60x30 -> 40x20 at z = 0, 20, 40. Ruled: two frusta, each 20/3 * (800+1800+1200) -> total 50666.67.
{
  const w = () => [sec(40, 20, 0), sec(60, 30, 20), sec(40, 20, 40)];
  report('three.ruled', 2 * (20 / 3) * (800 + 1800 + 1200), () => k.loft(w(), true, true));
  report('three.smooth', null, () => k.loft(w(), true, false), { note: 'no closed form. Reference: Simpson on a quadratic area law gives 60000; measured value is what the smooth B-spline gives' });
}
// L3: different edge counts: circle r=10 at z=0 to 20x20 square at z=30. No closed form (ruled).
{
  const circ = k.makeWire([k.makeCircleEdge(V([0, 0, 0]), V([0, 0, 1]), 10)]);
  const w = () => [circ, sec(20, 20, 30)];
  report('circle-to-square.ruled', null, () => k.loft(w(), true, true), { note: 'no closed form; mesh vs OCCT cross-check' });
  report('circle-to-square.smooth', null, () => k.loft(w(), true, false), { note: 'no closed form' });
}
// L4: point end. Rectangle 40x20 at z=0 lofted to the apex vertex at z=30. Hand (pyramid): A h / 3 = 800*30/3 = 8000.
{
  const apex = k.makeVertex(0, 0, 30);
  const w = () => [sec(40, 20, 0)];
  try {
    const t0 = performance.now();
    const r = k.loftWithVertices(w(), true, true, k.makeVertex(0, 0, 0), apex);
    const ms = +(performance.now() - t0).toFixed(2);
    row({ case: 'pyramid.loftWithVertices.ruled', ms, ...summary(k, r), hand: 8000 });
  } catch (e) { row({ case: 'pyramid.loftWithVertices.ruled', error: String(e.message ?? e), hand: 8000 }); }
}
// L5: loft with an open section list (shell, not solid): isSolid=false. Expect a shell, not a solid.
{
  report('frustum.shell.isSolid=false', null, () => k.loft([sec(40, 20, 0), sec(20, 10, 30)], false, true), { note: 'a shell: volume not meaningful' });
}
