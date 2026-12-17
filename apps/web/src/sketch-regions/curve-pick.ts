// Picking a sweep path in the view (P7-02b): a click on a sketch curve takes the connected chain it belongs to, and a click on
// a helix takes that helix. Pure functions over the finished sketches and the helix polylines, so the viewport and the tests
// share them. The chain is found by end points: curves meet where their ends coincide. A chain stops at a junction (three or
// more curves meet) and at a closed loop, which is a path of one curve.

import type { Id } from '../sketch/model/types';
import type { DisplaySketch, Vec3 } from './finished-sketch';

/** What a click on the path picks: the chain of a sketch's curves, or a helix feature. */
export type CurveTarget =
  | { readonly kind: 'sketch'; readonly sketchId: Id; readonly curveId: Id; readonly chain: readonly Id[] }
  | { readonly kind: 'helix'; readonly helixId: Id };

/** A helix in the view: its feature id and its points in model millimetres. */
export interface HelixPolyline {
  readonly id: Id;
  readonly points: readonly Vec3[];
}

type V2 = { readonly x: number; readonly y: number };

/** Two curve ends meet when they are this close (plane-local mm). */
const JOIN_TOL = 1e-4;

function meets(a: V2, b: V2): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) <= JOIN_TOL;
}

/**
 * The ids of the curves in the chain that holds `curveId`, in order from one end to the other. A chain stops at a junction
 * (a point where another curve meets, besides the two curves of the chain) and at its own start (a loop). A closed curve is
 * its own chain.
 */
export function chainOfCurve(sketch: DisplaySketch, curveId: Id): Id[] {
  const start = sketch.curveIds.indexOf(curveId);
  if (start < 0) return [];
  const ends = (i: number): readonly [V2, V2] => {
    const pts = sketch.curves[i]!;
    return [pts[0]!, pts[pts.length - 1]!];
  };
  if (meets(ends(start)[0], ends(start)[1])) return [curveId];
  // The curves other than `i` that have an end at point `p`.
  const meeting = (p: V2, i: number): number[] => {
    const out: number[] = [];
    for (let j = 0; j < sketch.curves.length; j++) {
      if (j === i) continue;
      const [a, b] = ends(j);
      if (meets(a, p) || meets(b, p)) out.push(j);
    }
    return out;
  };
  const chain: number[] = [start];
  // Extend at the far end, then at the near end. A junction or a loop stops the walk.
  for (const atEnd of [true, false]) {
    for (;;) {
      const cur = atEnd ? chain[chain.length - 1]! : chain[0]!;
      const [near, far] = ends(cur);
      const p = atEnd ? far : near;
      const next = meeting(p, cur);
      if (next.length !== 1) break;
      const j = next[0]!;
      if (chain.includes(j)) break;
      if (atEnd) chain.push(j);
      else chain.unshift(j);
    }
  }
  return chain.map((i) => sketch.curveIds[i]!);
}

/** Distance from a ray (unit direction) to a segment, and the ray's parameter at the closest point. */
function raySegment(o: Vec3, d: Vec3, a: Vec3, b: Vec3): { t: number; dist: number } {
  const v: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const w: Vec3 = [o[0] - a[0], o[1] - a[1], o[2] - a[2]];
  const dot = (p: Vec3, q: Vec3) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const A = dot(d, d);
  const B = dot(d, v);
  const C = dot(v, v);
  const D = dot(d, w);
  const E = dot(v, w);
  const den = A * C - B * B;
  // Closest parameters: s on the ray, r on the segment, clamped to the segment and to the ray's front.
  let r = den > 1e-12 ? (A * E - B * D) / den : 0;
  r = Math.min(1, Math.max(0, r));
  let s = (B * r - D) / A;
  if (s < 0) {
    s = 0;
    r = C > 1e-12 ? Math.min(1, Math.max(0, -E / C)) : 0;
  }
  const p: Vec3 = [o[0] + d[0] * s, o[1] + d[1] * s, o[2] + d[2] * s];
  const q: Vec3 = [a[0] + v[0] * r, a[1] + v[1] * r, a[2] + v[2] * r];
  return { t: s, dist: Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) };
}

/** The tolerance for a hit at ray distance t: a few pixels at the default view, so it grows with the distance. */
export function pickTolerance(t: number): number {
  return 0.3 + 0.008 * t;
}

/**
 * The curve or helix under the ray, or null. Sketch curves are taken from their plane (origin, x, y); a helix is its polyline.
 * The nearest hit within tolerance wins. `origin` and `dir` are the viewport's ray; `dir` need not be unit length.
 */
export function pickPathTarget(sketches: readonly DisplaySketch[], helices: readonly HelixPolyline[], origin: Vec3, dir: Vec3): CurveTarget | null {
  const len = Math.hypot(dir[0], dir[1], dir[2]);
  if (len === 0) return null;
  const d: Vec3 = [dir[0] / len, dir[1] / len, dir[2] / len];
  // The target is made only for the winning hit: a chain walk per segment would be needlessly slow.
  let best: { make: () => CurveTarget; margin: number } | null = null;
  const consider = (make: () => CurveTarget, a: Vec3, b: Vec3) => {
    const hit = raySegment(origin, d, a, b);
    if (hit.t <= 0) return;
    const tol = pickTolerance(hit.t);
    if (hit.dist > tol) return;
    const margin = hit.dist - tol;
    if (best === null || margin < best.margin) best = { make, margin };
  };
  for (const s of sketches) {
    const { origin: o, x, y } = s.frame;
    const to3 = (p: V2): Vec3 => [o[0] + p.x * x[0] + p.y * y[0], o[1] + p.x * x[1] + p.y * y[1], o[2] + p.x * x[2] + p.y * y[2]];
    s.curves.forEach((pts, i) => {
      const curveId = s.curveIds[i];
      if (curveId === undefined) return;
      const make = (): CurveTarget => ({ kind: 'sketch', sketchId: s.sketchId, curveId, chain: chainOfCurve(s, curveId) });
      for (let k = 0; k + 1 < pts.length; k++) consider(make, to3(pts[k]!), to3(pts[k + 1]!));
    });
  }
  for (const h of helices) {
    for (let k = 0; k + 1 < h.points.length; k++) {
      consider(() => ({ kind: 'helix', helixId: h.id }), h.points[k]!, h.points[k + 1]!);
    }
  }
  const winner = best as { make: () => CurveTarget; margin: number } | null;
  return winner === null ? null : winner.make();
}
