import { fileURLToPath } from 'node:url';
// Solid construction: box minus cylinder, fillet, chamfer, shell, revolve, loft.
// Volumes are checked against closed-form values; per-op timing is median of 5 runs.
import {
  box,
  cylinder,
  cut,
  fillet,
  chamfer,
  shell,
  edgeFinder,
  faceFinder,
  measureVolume,
  draw,
  sketchRevolve,
  sketchLoft,
  drawRectangle,
  faceCenter,
} from 'brepjs';
import { record, checkAnalytic, time, must, disposeResult } from './lib.mjs';


const SEC = 'solids';
const PI = Math.PI;

export function run() {
  // 1. Box minus cylinder. Box 40 x 20 x 10 at the origin corner; cylinder r=5 along Z
  //    centred at (20,10) and spanning z -5..25, so it pierces the box fully.
  //    Analytic: 8000 - pi*5^2*10 = 8000 - 785.398 = 7214.602
  const cutTime = time(
    () => {
      const b = box(40, 20, 10);
      const c = cylinder(5, 30, { at: [20, 10, -5] });
      const r = cut(b, c);
      b.delete?.();
      c.delete?.();
      return must(r, 'cut');
    },
    5,
    disposeResult
  );
  const cutVol = must(measureVolume(cutTime.value), 'measureVolume');
  checkAnalytic(SEC, 'box minus cylinder volume', cutVol, 8000 - PI * 25 * 10, 0.01);
  record(SEC, 'box minus cylinder timing', true, {
    coldMs: cutTime.coldMs,
    medianMs: cutTime.medianMs,
  });

  // 2. Fillet: four vertical edges, r=2.
  //    Each edge removes (1 - pi/4) r^2 per unit length, length 10.
  //    Analytic: 8000 - 4 * (1 - pi/4) * 4 * 10 = 7965.664
  const filletTime = time(
    () => {
      const b = box(40, 20, 10);
      const edges = edgeFinder().inDirection('Z').findAll(b);
      const f = fillet(b, edges, 2);
      b.delete?.();
      return must(f, 'fillet');
    },
    5,
    disposeResult
  );
  checkAnalytic(
    SEC,
    'fillet 4 vertical edges r=2 volume',
    must(measureVolume(filletTime.value), 'vol'),
    8000 - 4 * (1 - PI / 4) * 4 * 10,
    0.01
  );
  record(SEC, 'fillet timing', true, { coldMs: filletTime.coldMs, medianMs: filletTime.medianMs });

  // 3. Chamfer: same four vertical edges, symmetric distance d=2.
  //    Each edge removes a triangle of area d^2/2 = 2, length 10. Analytic: 8000 - 4*2*10 = 7920.
  const chamTime = time(
    () => {
      const b = box(40, 20, 10);
      const edges = edgeFinder().inDirection('Z').findAll(b);
      const c = chamfer(b, edges, 2);
      b.delete?.();
      return must(c, 'chamfer');
    },
    5,
    disposeResult
  );
  checkAnalytic(
    SEC,
    'chamfer 4 vertical edges d=2 volume',
    must(measureVolume(chamTime.value), 'vol'),
    8000 - 4 * ((2 * 2) / 2) * 10,
    0.01
  );
  record(SEC, 'chamfer timing', true, { coldMs: chamTime.coldMs, medianMs: chamTime.medianMs });

  // 4. Shell: remove the top face of a 40 x 20 x 10 box, wall 1 mm.
  //    Cavity is 38 x 18 x 9 (open top). Analytic: 8000 - 38*18*9 = 1844.
  const shellTime = time(
    () => {
      const b = box(40, 20, 10);
      // Z-normal faces are top and bottom; keep the one with the highest centroid.
      const pick = [pickHighest(faceFinder().inDirection('Z').findAll(b))];
      const s = shell(b, pick, 1);
      b.delete?.();
      return must(s, 'shell');
    },
    5,
    disposeResult
  );
  checkAnalytic(
    SEC,
    'shell (open top, wall 1) volume',
    must(measureVolume(shellTime.value), 'vol'),
    8000 - 38 * 18 * 9,
    0.05
  );
  record(SEC, 'shell timing', true, { coldMs: shellTime.coldMs, medianMs: shellTime.medianMs });

  // 5. Revolve: rectangle x in [5,10], z in [0,20] on the XZ plane, revolved 360 deg about Z.
  //    Analytic: pi*(10^2 - 5^2)*20 = 4712.389
  const revTime = time(
    () => {
      const sk = draw([5, 0]).hLine(5).vLine(20).hLine(-5).close().sketchOnPlane('XZ');
      return must({ ok: true, value: sketchRevolve(sk, [0, 0, 1]) }, 'revolve');
    },
    5,
    disposeResult
  );
  checkAnalytic(
    SEC,
    'revolve annulus 5..10 x 20 volume',
    must(measureVolume(revTime.value), 'vol'),
    PI * (100 - 25) * 20,
    0.05
  );
  record(SEC, 'revolve timing', true, { coldMs: revTime.coldMs, medianMs: revTime.medianMs });

  // 6. Ruled loft: 40x20 at z=0 to 20x10 at z=30 (planar frustum).
  //    Analytic (prismatoid): h/3 * (A1 + A2 + sqrt(A1*A2)) = 10 * (800 + 200 + 400) = 14000
  const loftTime = time(
    () => {
      const a = drawRectangle(40, 20).sketchOnPlane('XY', 0);
      const b = drawRectangle(20, 10).sketchOnPlane('XY', 30);
      return must({ ok: true, value: sketchLoft(a, [b], { ruled: true }) }, 'loft');
    },
    5,
    disposeResult
  );
  checkAnalytic(
    SEC,
    'ruled loft frustum volume',
    must(measureVolume(loftTime.value), 'vol'),
    14000,
    0.05
  );
  record(SEC, 'loft timing', true, { coldMs: loftTime.coldMs, medianMs: loftTime.medianMs });

  return { solids: { cut: cutTime.value, fillet: filletTime.value, chamfer: chamTime.value } };
}

// Face with the largest centre-of-mass Z, using the topology helpers.
function pickHighest(faces) {
  let best = faces[0];
  let bestZ = -Infinity;
  for (const f of faces) {
    const z = faceCentroidZ(f);
    if (z > bestZ) {
      bestZ = z;
      best = f;
    }
  }
  return best;
}

function faceCentroidZ(f) {
  return faceCenter(f)[2];
}

// self-run when executed directly (node scripts/01-solids.mjs)
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { init } = await import('brepjs');
  await init();
  run();
}
