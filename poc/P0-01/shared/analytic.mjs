// Shared analytic reference for the P0-01 OCCT binding comparison.
// Pipeline (identical for every candidate):
//   1. box 20 x 20 x 10 (origin corner)
//   2. cut a vertical cylinder r=4 through the centre (x=y=10), full height
//   3. fillet the four outer vertical edges, r=2
//   4. chamfer the top rim of the hole, d=1 on both faces
//   5. tessellate (linear deflection 0.01), check mesh volume
//   6. export STEP, re-import, check volume
// Closed-form volumes below. Every value is exact except the mesh volume,
// which is an approximation of the curved faces.

export const L = 20, W = 20, H = 10;
export const HOLE_R = 4;
export const FILLET_R = 2;
export const CHAMFER_D = 1;

export const V_BOX = L * W * H;                                  // 4000
export const V_AFTER_CUT = V_BOX - Math.PI * HOLE_R ** 2 * H;     // 4000 - 160 pi
// Fillet of a convex 90 degree edge removes (1 - pi/4) r^2 per unit length.
export const V_AFTER_FILLET = V_AFTER_CUT - 4 * (1 - Math.PI / 4) * FILLET_R ** 2 * H;
// Chamfer on the circular 90 degree rim of the hole. The removed region is a
// triangle (legs d, area d^2/2) swept around the axis. By Pappus, its centroid
// sits at radius R + d/3, so the removed volume is 2 pi (R + d/3) d^2/2 = pi d^2 (R + d/3).
// (A naive pi R d^2 ignores the centroid offset and is 1.047 mm^3 too small.)
export const V_AFTER_CHAMFER = V_AFTER_FILLET - Math.PI * CHAMFER_D ** 2 * (HOLE_R + CHAMFER_D / 3);

export const EXPECTED = {
  bboxSize: [L, W, H],
  volumeBox: V_BOX,
  volumeAfterCut: V_AFTER_CUT,
  volumeAfterFillet: V_AFTER_FILLET,
  volumeAfterChamfer: V_AFTER_CHAMFER,
};

export function relErr(actual, expected) {
  return Math.abs(actual - expected) / Math.abs(expected);
}

// Signed-volume of a closed triangle mesh (divergence theorem).
export function meshVolume(positions, indices) {
  let v = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const ax = positions[a], ay = positions[a + 1], az = positions[a + 2];
    const bx = positions[b], by = positions[b + 1], bz = positions[b + 2];
    const cx = positions[c], cy = positions[c + 1], cz = positions[c + 2];
    v += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  return Math.abs(v);
}

// Timing helper: runs fn `repeats` times, returns first (cold) and median.
export async function timeIt(fn, repeats = 7) {
  let cold = null, samples = [], last;
  for (let i = 0; i < repeats + 1; i++) {
    const t0 = performance.now();
    last = await fn();
    const dt = performance.now() - t0;
    if (i === 0) cold = dt; else samples.push(dt);
  }
  samples.sort((a, b) => a - b);
  return { cold, median: samples[Math.floor(samples.length / 2)], value: last };
}

export function report(name, rows) {
  const out = { candidate: name, checks: rows };
  console.log(JSON.stringify(out, null, 2));
  const failed = rows.filter((r) => !r.pass);
  console.log(failed.length ? `FAILED: ${failed.map((r) => r.check).join(', ')}` : 'ALL CHECKS PASS');
  return failed.length === 0;
}
