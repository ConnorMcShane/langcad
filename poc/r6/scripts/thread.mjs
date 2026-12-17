// R6-00 experiment 2: threads as real solids and as cosmetic helices. Run: npm run thread
// Profiles use ISO 68-1 / ISO 262 basic values (assumed here, derived from P and the standard constants):
//   external: major d, root (minor) d3 = d - 1.22687 P, flat crest P/8 at major, flat root P/4
//   internal: minor D1 = d - 1.08253 P, flat crest P/4 at minor, flat root P/8 at major
// occt-wasm threadGroove: the groove solid (void) of one right-handed thread between cover and root radii.
// Flank line is kept when the cover radius moves (clearance or a non-coincident cover).
import { initKernel, V, meshVolume, summary, row } from './common.mjs';

const { kernel: k } = await initKernel();
const PI = Math.PI;
const mem = () => process.memoryUsage().rss / 1048576;

/** Groove parameters for an ISO thread. `kind` 'external' (rod) or 'internal' (hole/nut).
 *  `clearance` is diametral (mm). `coverExtend` moves the cover outside the body along the flank line (mm). */
export function grooveFor({ d, P, kind, length, clearance = 0, coverExtend = 0 }) {
  const major = d / 2;
  const minorExt = (d - 1.22687 * P) / 2;   // external root radius
  const minorInt = (d - 1.08253 * P) / 2;   // internal minor radius
  let cover, root, cHW, rHW;
  if (kind === 'external') {
    cover = major - clearance / 2;          // crest of the rod
    root = minorExt;                        // root of the rod's groove
    cHW = 7 * P / 16;                       // half the void width at the crest (flat crest P/8)
    rHW = P / 8;                            // half the void width at the root (flat root P/4)
    cover = cover + coverExtend;            // outside the rod: void beyond the surface is not removed
  } else {
    cover = minorInt + clearance / 2;       // bore of the nut
    root = major;                           // root of the nut's groove
    cHW = 3 * P / 8;                        // half width at the bore (flat crest P/4)
    rHW = P / 16;                           // half width at the root (flat root P/8)
    cover = cover - coverExtend;            // inside the hole: void there is already empty
  }
  // Flank line: half width as a function of radius, through (root, rHW) and (cover0, cHW). Keep it when the cover moves.
  const coverBase = kind === 'external' ? (major - clearance / 2) : (minorInt + clearance / 2);
  const slope = (cHW - rHW) / (coverBase - root);
  const coverHW = rHW + (cover - root) * slope;
  return { groove: { pitch: P, length, coverRadius: cover, rootRadius: root, coverHalfWidth: coverHW, rootHalfWidth: rHW }, cover, root, cHW, rHW };
}

/** Hand value for the void: trapezoid in the meridian plane, swept one helical turn per pitch (Pappus for a screw
 *  motion, assumed), so V = A * 2*pi * r_c * turns. Only the part inside the cut body counts; pass `clipAt` for the
 *  external case where the cover is at the rod surface (clipAt = cover). */
export function grooveHandVolume(g, length, P) {
  const depth = Math.abs(g.cover - g.root);
  const wc = 2 * g.groove.coverHalfWidth, wr = 2 * g.groove.rootHalfWidth;
  const A = (wc + wr) / 2 * depth;
  const yc = depth * (wr + 2 * wc) / (3 * (wr + wc));          // centroid distance from the root side
  const rc = g.root + Math.sign(g.cover - g.root) * yc;        // radius of the centroid (cover side is outward or inward)
  return { area: A, rc, volume: A * 2 * PI * rc * (length / P) };
}

function time(fn) { const t0 = performance.now(); const v = fn(); return { v, ms: +(performance.now() - t0).toFixed(2) }; }

function meshStats(shape) {
  const t = time(() => k.tessellate(shape, 0.1, 0.5));
  return { meshMs: t.ms, vertices: t.v.vertexCount, triangles: t.v.triangleCount, meshBytes: t.v.positions.byteLength + t.v.normals.byteLength + t.v.indices.byteLength };
}

function caseRun(name, { d, P, length, kind, clearance = 0, coverExtend = 0 }) {
  const rss0 = mem();
  const g = grooveFor({ d, P, kind, length, clearance, coverExtend });
  const gExact = grooveFor({ d, P, kind, length, clearance, coverExtend: 0 });   // the part inside the body is the same for any extension
  const bodyR = gExact.cover;                                                   // rod radius (external) or bore radius (internal)
  const origin = V([0, 0, 0]), axis = V([0, 0, 1]);
  const gr = time(() => k.threadGroove(origin, axis, g.groove));
  const groove = gr.v;
  const gsum = summary(k, groove);
  const hand = grooveHandVolume(gExact, length, P);   // the void inside the body
  let body, bodyHand, bodyMs;
  const boolTimes = [];
  if (kind === 'external') {
    bodyHand = PI * bodyR ** 2 * length - hand.volume;
    for (let i = 0; i < 3; i++) {
      const rod = k.makeCylinder(bodyR, length);          // rod at the crest radius (axis z, base at z=0)
      const cut = time(() => k.cut(rod, groove));
      boolTimes.push(cut.ms); body = cut.v;
    }
  } else {
    bodyHand = PI * (25 - bodyR ** 2) * length - hand.volume;
    for (let i = 0; i < 3; i++) {
      const block = k.makeCylinder(5, length);
      const hole = k.makeCylinder(bodyR, length + 2);     // bore at the minor radius, drilled before threading
      const drilled = time(() => k.cut(block, hole));
      const cut = time(() => k.cut(drilled.v, groove));
      boolTimes.push(cut.ms); body = cut.v;
    }
  }
  bodyMs = [...boolTimes].sort((a, b) => a - b)[1];
  const s = summary(k, body);
  const mv = +meshVolume(k.tessellate(body, 0.02, 0.1)).toFixed(3);
  const handBody = bodyHand;
  const rss1 = mem();
  row({
    case: name, kind, d, P, length, clearance, coverExtend,
    grooveMs: gr.ms, grooveFaces: gsum.faces, grooveValid: gsum.valid, grooveVolume: gsum.volume,
    voidHandVolume: +hand.volume.toFixed(3), voidHandArea: +hand.area.toFixed(4),
    booleanMsMedianOf3: bodyMs, booleanMsAll: boolTimes, faces: s.faces, edges: s.edges, solids: s.solids, valid: s.valid,
    volume: s.volume, meshVolume: mv, handVolume: +handBody.toFixed(3), errPct: +(((s.volume - handBody) / handBody) * 100).toFixed(3),
    bodyRadius: +bodyR.toFixed(5), coverRadius: +g.cover.toFixed(5), rootRadius: +g.root.toFixed(5), coverHalfWidth: +g.groove.coverHalfWidth.toFixed(5), rootHalfWidth: +g.groove.rootHalfWidth.toFixed(5),
    ...meshStats(body), rssDeltaMB: +(rss1 - rss0).toFixed(1),
  });
  return body;
}

// The thread solids, at the 12 mm length the mission asks for.
caseRun('M6x1.external.12mm.exact', { d: 6, P: 1, length: 12, kind: 'external' });
caseRun('M6x1.internal.12mm.exact', { d: 6, P: 1, length: 12, kind: 'internal' });
caseRun('M6x1.external.12mm.coverOut0.1', { d: 6, P: 1, length: 12, kind: 'external', coverExtend: 0.1 });
caseRun('M6x1.internal.12mm.coverIn0.1', { d: 6, P: 1, length: 12, kind: 'internal', coverExtend: 0.1 });
caseRun('M3x0.5.external.12mm.exact', { d: 3, P: 0.5, length: 12, kind: 'external' });
caseRun('M3x0.5.internal.12mm.exact', { d: 3, P: 0.5, length: 12, kind: 'internal' });
// Printing clearance: diametral 0.2 mm on the external major and the internal minor.
caseRun('M6x1.external.12mm.clear0.2', { d: 6, P: 1, length: 12, kind: 'external', clearance: 0.2 });
caseRun('M6x1.internal.12mm.clear0.2', { d: 6, P: 1, length: 12, kind: 'internal', clearance: 0.2 });
caseRun('M3x0.5.external.12mm.clear0.15', { d: 3, P: 0.5, length: 12, kind: 'external', clearance: 0.15 });
caseRun('M3x0.5.internal.12mm.clear0.15', { d: 3, P: 0.5, length: 12, kind: 'internal', clearance: 0.15 });

// Cosmetic thread: only the helix drawn at the thread diameter (no solid, no boolean).
for (const [name, d, P, kind] of [['M6x1.cosmetic.external', 6, 1, 'external'], ['M6x1.cosmetic.internal', 6, 1, 'internal'], ['M3x0.5.cosmetic.external', 3, 0.5, 'external']]) {
  const r = kind === 'external' ? d / 2 : (d - 1.08253 * P) / 2;
  const t = time(() => k.makeHelixWire(V([0, 0, 0]), V([0, 0, 1]), P, 12, r));
  const wf = time(() => k.wireframe(t.v, { deflection: 0.05, source: 'curve' }));
  row({ case: name, kind: 'cosmetic', ms: t.ms, edges: k.getSubShapes(t.v, 'edge').length, length: +k.getLength(t.v).toFixed(3), wireframePoints: wf.v.pointCount, wireframeMs: wf.ms, solidFaces: 0 });
}
