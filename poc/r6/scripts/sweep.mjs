// R6-00 experiment 1a: sweep along a path. Run: npm run sweep (or node scripts/sweep.mjs)
// Measures time (median of 3 fresh builds), OCCT volume, independent mesh volume, validity,
// and history coverage (every result face labelled by spine edge and profile edge).
import { initKernel, polyWire, rectWire, V, meshVolume, summary, row } from './common.mjs';

const { kernel: k } = await initKernel();
const MAXINT = 2147483647;
const PI = Math.PI;

function median(xs) { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; }

/** Run build() three times; keep the last result for measurement. */
function bench(build) {
  const times = [];
  let last;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    last = build();
    times.push(performance.now() - t0);
  }
  return { result: last, ms: +median(times).toFixed(2) };
}

/** History coverage: how many result faces carry a label (profile edge, spine edge) from sweepWithHistory. */
function coverage(build, profileWire, spineWire, options) {
  try {
    const h = k.sweepWithHistory(profileWire, spineWire, [], MAXINT, options);
    const total = k.getSubShapes(h.result, 'face').length;
    const labelled = new Set();
    const arr = h.spineGeneratedIndexed;
    for (let i = 0; i + 3 < arr.length; i += 4) labelled.add(arr[i + 3]);
    for (const f of h.firstShapeIndexed) labelled.add(f);
    for (const f of h.lastShapeIndexed) labelled.add(f);
    return { totalFaces: total, labelledFaces: labelled.size, spineGeneratedTriples: arr.length / 4, firstCap: h.firstShapeIndexed.length, lastCap: h.lastShapeIndexed.length };
  } catch (e) {
    return { error: String(e.message ?? e) };
  }
}

function report(name, hand, build, profileWire, spineWire, options, extra = {}) {
  let r;
  try {
    const { result, ms } = bench(build);
    const s = summary(k, result);
    const mesh = k.tessellate(result, 0.02, 0.1);
    const mv = +meshVolume(mesh).toFixed(3);
    row({ case: name, ms, ...s, meshVolume: mv, hand, errPct: hand ? +(((s.volume - hand) / hand) * 100).toFixed(4) : null, history: coverage(build, profileWire, spineWire, options), ...extra });
  } catch (e) {
    row({ case: name, error: String(e.message ?? e), code: e.code, hand, ...extra });
  }
}

// ---- case 1: straight spine, centred 10 x 5 rectangle, 50 long. Hand: 10*5*50 = 2500.
{
  const prof = rectWire(k, [0, 0, 0], [1, 0, 0], [0, 1, 0], 10, 5);
  const spine = polyWire(k, [[0, 0, 0], [0, 0, 50]]);
  const opts = { mode: 0 };
  report('straight.sweepFull.Fixed', 2500, () => k.sweepFull(prof, spine, opts), prof, spine, opts);
  report('straight.sweep', 2500, () => k.sweep(prof, spine), prof, spine, undefined);
  report('straight.sweepPipeShell', 2500, () => k.sweepPipeShell(prof, spine), prof, spine, undefined);
}

// ---- case 2: bend. Circular arc R=40, 90 degrees in XY. Rectangle 10 (radial) x 5 (Z), centred on the
// spine start, in the plane normal to the start tangent. Pappus: V = A * R * theta = 50 * 40 * pi/2.
{
  const R = 40;
  const arc = k.makeCircleArc(V([0, 0, 0]), V([0, 0, 1]), R, 0, PI / 2);
  const spine = k.makeWire([arc]);
  const prof = rectWire(k, [R, 0, 0], [1, 0, 0], [0, 0, 1], 10, 5);
  const hand = 50 * R * (PI / 2);
  for (const [label, mode] of [['Fixed', 0], ['Frenet', 1], ['FixedUp', 2], ['Parallel', 4]]) {
    const opts = { mode, up: V([0, 0, 1]) };
    report(`bend90.sweepFull.${label}`, hand, () => k.sweepFull(prof, spine, opts), prof, spine, opts);
  }
}

// ---- case 3: L corner (two legs, 50 each), centred 10 x 5 section normal to leg 1. Mitre (RightCorner) by
// the partition argument gives A*L = 50*100 = 5000 exactly. Round corner is not derived; reported as measured.
for (const [label, tm] of [['Transformed', 0], ['RightCorner', 1], ['RoundCorner', 2]]) {
  const prof = rectWire(k, [0, 0, 0], [0, 1, 0], [0, 0, 1], 10, 5);
  const spine = polyWire(k, [[0, 0, 0], [50, 0, 0], [50, 50, 0]]);
  const opts = { transitionMode: tm };
  report(`corner.sweepFull.${label}`, label === 'RoundCorner' ? null : 5000, () => k.sweepFull(prof, spine, opts), prof, spine, opts, { note: label === 'RoundCorner' ? 'no closed-form hand value; measured only' : 'mitre partition argument' });
}
report('corner.sweep.default', 5000, () => k.sweep(rectWire(k, [0, 0, 0], [0, 1, 0], [0, 0, 1], 10, 5), polyWire(k, [[0, 0, 0], [50, 0, 0], [50, 50, 0]])), rectWire(k, [0, 0, 0], [0, 1, 0], [0, 0, 1], 10, 5), polyWire(k, [[0, 0, 0], [50, 0, 0], [50, 50, 0]]), undefined, { note: 'sweep() default transition' });

// ---- case 4: twist. Straight 20 mm spine, 4 x 4 square, auxiliary helix (guide) for a quarter turn over 20 mm.
// Volume is unchanged by twist: 4*4*20 = 320 (the same figure OCCT's own docs give for a 90 degree twist).
{
  const prof = rectWire(k, [0, 0, 0], [1, 0, 0], [0, 1, 0], 4, 4);
  const spine = polyWire(k, [[0, 0, 0], [0, 0, 20]]);
  const aux = k.makeHelixWire(V([3, 0, 0]), V([0, 0, 1]), 80, 20, 3);
  const opts = { mode: 3, auxSpine: aux };
  report('twist90.sweepFull.Auxiliary', 320, () => k.sweepFull(prof, spine, opts), prof, spine, opts);
}

// ---- case 5: upright. A helix spine (radius 20, pitch 10, 1.5 turns, 30 high) with a 8 x 2 section centred
// on the spine start, in the radial plane. First-order hand value: V = A * L_helix (centred section).
{
  const R = 20, P = 10, turns = 1.5;
  const L = turns * Math.sqrt((2 * PI * R) ** 2 + P ** 2);
  const spine = k.makeHelixWire(V([0, 0, 0]), V([0, 0, 1]), P, turns * P, R);
  const prof = rectWire(k, [R, 0, 0], [1, 0, 0], [0, 0, 1], 2, 8);
  for (const [label, mode] of [['Fixed', 0], ['Frenet', 1], ['FixedUp', 2]]) {
    const opts = { mode, up: V([0, 0, 1]) };
    // Upright check: z-extent of the cap at the far end of the helix. The section is 8 mm tall; a section that
    // stays upright keeps its z-extent near 8 mm, one that tilts with the helix gives less.
    const body = k.sweepFull(prof, spine, opts);
    const h = k.sweepWithHistory(prof, spine, [], MAXINT, opts);
    const faces = k.getSubShapes(h.result, 'face');
    const lastIdx = h.lastShapeIndexed[0];
    const bb = k.getBoundingBox(faces[lastIdx]);
    const capZSpan = +(bb.zmax - bb.zmin).toFixed(3);
    report(`helix.sweepFull.${label}`, 16 * L, () => k.sweepFull(prof, spine, opts), prof, spine, opts, { helixLength: +L.toFixed(3), lastCapZSpanMm: capZSpan, note: 'hand = A*L_helix, first order; lastCapZSpan 8 = upright' });
  }
}
