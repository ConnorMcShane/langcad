import { fileURLToPath } from 'node:url';
// 2D sketch extrude (profile with a hole), helical sweep, and the library thread().
// Each volume is compared with a closed-form value; the tolerance is stated per check.
import {
  draw,
  drawCircle,
  translateDrawing,
  sketchExtrude,
  helix,
  circle,
  wire,
  sweep,
  thread,
  measureVolume,
  isValid,
  getKernelCapabilities,
} from 'brepjs';
import { record, checkAnalytic, time, must, disposeResult } from './lib.mjs';


const SEC = 'sketch-sweep-thread';
const PI = Math.PI;

export function run() {
  // 1. Sketch extrude with a hole, built with 2D booleans.
  //    L-profile: (0,0),(40,0),(40,10),(20,10),(20,20),(0,20). Area = 40*10 + 20*10 = 600.
  //    Hole: circle r=3 at (10,5), area pi*9. Extrude 4.
  //    Analytic: (600 - 9*pi) * 4 = 2286.903
  const extrudeTime = time(
    () => {
      const outer = draw([0, 0])
        .lineTo([40, 0])
        .lineTo([40, 10])
        .lineTo([20, 10])
        .lineTo([20, 20])
        .lineTo([0, 20])
        .close();
      const hole = translateDrawing(drawCircle(3), 10, 5);
      const profile = outer.cut(hole);
      const sk = profile.sketchOnPlane('XY');
      return must({ ok: true, value: sketchExtrude(sk, 4) }, 'sketchExtrude');
    },
    5,
    disposeResult
  );
  checkAnalytic(
    SEC,
    'sketch L-profile with hole, extruded 4 volume',
    must(measureVolume(extrudeTime.value), 'vol'),
    (600 - 9 * PI) * 4,
    0.05
  );
  record(SEC, 'sketch extrude timing', true, {
    coldMs: extrudeTime.coldMs,
    medianMs: extrudeTime.medianMs,
  });

  // 2. Helical sweep of a circular profile (pipe) along a helix.
  //    Pipe volume = pi * rc^2 * L, where L is the helix arc length (exact for a circular
  //    section perpendicular to the path, because the curvature term integrates to zero).
  //    Helix: pitch p=5, height H=20 (4 turns), radius R=10. L = n*sqrt((2 pi R)^2 + p^2), n = H/p.
  //    rc = 1. Analytic V = pi * 1 * L.
  const p = 5;
  const H = 20;
  const R = 10;
  const rc = 1;
  const nTurns = H / p;
  const Lhelix = nTurns * Math.sqrt((2 * PI * R) ** 2 + p * p);
  const sweepTime = time(
    () => {
      const spine = helix(p, H, R);
      const tangent = [0, 2 * PI * R, p];
      const prof = circle(rc, { at: [R, 0, 0], axis: tangent });
      const w = must(wire([prof]), 'wire');
      return must(sweep(w, spine), 'sweep');
    },
    3,
    disposeResult
  );
  const sweepVol = must(measureVolume(sweepTime.value), 'vol');
  checkAnalytic(SEC, 'helical pipe sweep volume (pi*rc^2*L)', sweepVol, PI * rc * rc * Lhelix, 1);
  record(SEC, 'helical sweep validity', isValid(sweepTime.value), { note: 'isValid()' });
  record(SEC, 'helical sweep timing', true, {
    coldMs: sweepTime.coldMs,
    medianMs: sweepTime.medianMs,
  });

  // 3. Library thread(): ridge built by lofting rotated tooth sections (see threadFns.ts).
  //    Read from source: tooth half-width a = 0.42p, depth = 0.6p, root at radius r0 - 0.3
  //    (fixed 0.3 mm overlap into the core), apex at r0 + depth, sharp crest.
  //    Triangle in the meridian plane: base 2a at radial r0-0.3, height depth+0.3.
  //    Area A = a*(depth+0.3); centroid radius rbar = (r0-0.3) + (depth+0.3)/3.
  //    Pappus for a helical sweep of an injective profile: V = A * 2*pi*rbar * turns.
  //    The loft uses chords between sections, so the exact helicoid is approximated from
  //    below; the expected shortfall is about theta^2/6 with theta = 2*pi/sectionsPerTurn.
  const pitch = 2;
  const height = 10;
  const r0 = 4;
  const depth = 0.6 * pitch;
  const a = 0.42 * pitch;
  const A = a * (depth + 0.3);
  const rbar = r0 - 0.3 + (depth + 0.3) / 3;
  const turns = height / pitch;
  const Vexact = A * 2 * PI * rbar * turns;
  const threadRuns = {};
  for (const sectionsPerTurn of [20, 40, 80]) {
    const t = time(
      () => must(thread({ radius: r0, pitch, height, sectionsPerTurn }), 'thread'),
      3,
      disposeResult
    );
    const v = must(measureVolume(t.value), 'vol');
    const theta = (2 * PI) / sectionsPerTurn;
    const chordExpect = Vexact * (1 - (theta * theta) / 6);
    threadRuns[sectionsPerTurn] = { v, t };
    checkAnalytic(
      SEC,
      `thread() ridge volume, sectionsPerTurn=${sectionsPerTurn} vs exact helicoid`,
      v,
      Vexact,
      sectionsPerTurn >= 80 ? 0.5 : 2.5
    );
    record(SEC, `thread() chord-model prediction, sectionsPerTurn=${sectionsPerTurn}`, true, {
      predictedByChordModel: chordExpect,
      measured: v,
      note: 'informational',
    });
    record(SEC, `thread() validity, sectionsPerTurn=${sectionsPerTurn}`, isValid(t.value), {
      coldMs: t.coldMs,
      medianMs: t.medianMs,
    });
  }

  record(SEC, 'kernel capabilities', true, { caps: getKernelCapabilities() });
  return { thread: threadRuns[20].t.value, sweep: sweepTime.value };
}

// self-run when executed directly (node scripts/02-sketch-sweep-thread.mjs)
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { init } = await import('brepjs');
  await init();
  run();
}
