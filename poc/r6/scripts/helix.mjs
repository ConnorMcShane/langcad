// R6-00 experiment 1c: helix curves. Run: npm run helix
import { initKernel, V, row } from './common.mjs';
const { kernel: k } = await initKernel();
const PI = Math.PI;
function run(name, pitch, turns, R) {
  const height = turns * pitch;
  const L = turns * Math.sqrt((2 * PI * R) ** 2 + pitch ** 2);
  const t0 = performance.now();
  const h = k.makeHelixWire(V([0, 0, 0]), V([0, 0, 1]), pitch, height, R);
  const ms = +(performance.now() - t0).toFixed(3);
  const len = k.getLength(h);
  const end = k.vertexPosition ? null : null;
  const hl = k.makeHelixWire(V([0, 0, 0]), V([0, 0, 1]), pitch, height, R);
  const t1 = performance.now();
  const mesh = k.wireframe(h, { deflection: 0.05, source: 'curve' });
  const wms = +(performance.now() - t1).toFixed(2);
  row({ case: name, pitch, turns, radius: R, ms, lengthMeasured: +len.toFixed(4), lengthHand: +L.toFixed(4), errPct: +(((len - L) / L) * 100).toFixed(5), edges: k.getSubShapes(h, 'edge').length, wireframeMs: wms, wireframeKeys: Object.keys(mesh), handed: null });
}
run('M6x1.r3.1turn', 1, 12, 3);
run('M6x1.r3.12turns', 1, 12, 3);
run('M3x0.5.r1.5.24turns', 0.5, 24, 1.5);
run('large.r50.p10.5turns', 10, 5, 50);
// Handedness: sample the curve and check the sense of rotation about +Z as z rises.
// A right-handed helix turns counter-clockwise (angle increases) while z increases.
for (const [label, left] of [['right', false], ['left', true]]) {
  const hh = k.makeHelixWireHanded(V([0, 0, 0]), V([0, 0, 1]), 10, 10, 5, left);
  const wf = k.wireframe(hh, { deflection: 0.01, source: 'curve' });
  const P = wf.points;
  const n = wf.pointCount;
  const x0 = P[0], y0 = P[1], z0 = P[2], x1 = P[3 * Math.floor(n / 4)], y1 = P[3 * Math.floor(n / 4) + 1], z1 = P[3 * Math.floor(n / 4) + 2];
  // Sign of the turn between the first two samples (both near the start): cross product z-component. Positive = CCW about +Z.
  const xa = P[0], ya = P[1], za = P[2], xb = P[3], yb = P[4], zb = P[5];
  const turnSign = Math.sign(xa * yb - ya * xb);
  row({ case: `handedness.${label}`, first: [xa, ya, za].map((v) => +v.toFixed(4)), second: [xb, yb, zb].map((v) => +v.toFixed(4)), ccwAboutPlusZ: turnSign > 0, zRises: zb > za, rightHandedIfCcwAndRising: turnSign > 0 && zb > za, lengthMeasured: +k.getLength(hh).toFixed(4) });
}
