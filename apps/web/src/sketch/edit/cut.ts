/**
 * Splitting curves at their crossings, and finding where an end meets the next curve. Pure maths for trim and extend.
 *
 * A curve is walked by a parameter: t in [0, 1] along a line, the angle swept from the start for an arc, and the angle
 * for a circle. Pieces are intervals of that parameter.
 */
import { curveIntersections, distanceToCurve, type ArcCurve, type Curve, type LineCurve } from '../geometry/curves';
import { angleOf, ccwSweep, dist, dot, lerp2, polar, sub, unit, type Vec2 } from '../geometry/vec2';

/** Pieces shorter than this (mm) are slivers and are dropped. */
export const MIN_PIECE = 1e-6;
const TWO_PI = Math.PI * 2;
/** Parameters this close to a boundary are the boundary. */
const EPS = 1e-9;
/** Far enough to meet anything in a sketch; used for the ray that a line end is extended along. */
const FAR = 1e6;

/** One piece of a curve, between two parameters. The flags say whether an end is one of the original curve's ends. */
export interface Interval {
  readonly from: number;
  readonly to: number;
  readonly keepStart: boolean;
  readonly keepEnd: boolean;
}

/** The parameter of a point along a curve (see the module note). A point off the curve gives its projection's parameter. */
export function paramOf(curve: Curve, p: Vec2): number {
  if (curve.kind === 'line') {
    const d = sub(curve.b, curve.a);
    return dot(sub(p, curve.a), d) / dot(d, d);
  }
  if (curve.kind === 'circle') return ccwSweep(0, angleOf(sub(p, curve.c)));
  return ccwSweep(curve.a0, angleOf(sub(p, curve.c)));
}

/** The curve between two parameters. An arc piece keeps the arc's centre and radius. */
export function pieceCurve(curve: Curve, from: number, to: number): LineCurve | ArcCurve {
  if (curve.kind === 'line') return { kind: 'line', a: lerp2(curve.a, curve.b, from), b: lerp2(curve.a, curve.b, to) };
  const a0 = curve.kind === 'arc' ? curve.a0 : 0;
  return { kind: 'arc', c: curve.c, r: curve.r, a0: a0 + from, sweep: to - from };
}

/** The length of a piece, in mm. */
export function pieceLength(curve: Curve, from: number, to: number): number {
  if (curve.kind === 'line') return (to - from) * dist(curve.a, curve.b);
  return (to - from) * curve.r;
}

/**
 * Parameters where other curves cross this curve, sorted and without repeats. A line's ends and an arc's ends are not
 * crossings: they are the boundaries of the curve. A circle has no ends, so a crossing at angle 0 is kept.
 */
export function crossingParams(curve: Curve, others: readonly Curve[]): number[] {
  const out: number[] = [];
  const span = curve.kind === 'line' ? 1 : curve.kind === 'arc' ? curve.sweep : TWO_PI;
  for (const other of others) {
    for (const p of curveIntersections(curve, other)) {
      let t = paramOf(curve, p);
      // A crossing a hair before the start of a circle or arc reads as just under a full turn.
      if (t > TWO_PI - EPS) t = 0;
      if (curve.kind !== 'circle' && (t <= EPS || t >= span - EPS)) continue;
      if (!out.some((q) => Math.abs(q - t) < 1e-7)) out.push(t);
    }
  }
  return out.sort((a, b) => a - b);
}

/**
 * The pieces of a curve cut at the given crossings. A line or arc is cut between its two ends. A circle needs at least
 * two crossings to be cut into arcs; with fewer, it has no piece left and the caller removes it whole.
 */
export function splitCurve(curve: Curve, cuts: readonly number[]): Interval[] {
  if (curve.kind === 'circle') {
    if (cuts.length < 2) return [];
    const out: Interval[] = [];
    for (let i = 0; i < cuts.length; i++) {
      const from = cuts[i]!;
      const to = i + 1 < cuts.length ? cuts[i + 1]! : cuts[0]! + TWO_PI;
      out.push({ from, to, keepStart: false, keepEnd: false });
    }
    return out.filter((iv) => pieceLength(curve, iv.from, iv.to) > MIN_PIECE);
  }
  const end = curve.kind === 'line' ? 1 : curve.sweep;
  const bounds = [0, ...cuts, end];
  const out: Interval[] = [];
  for (let i = 0; i + 1 < bounds.length; i++) {
    const from = bounds[i]!;
    const to = bounds[i + 1]!;
    out.push({ from, to, keepStart: i === 0, keepEnd: i + 2 === bounds.length });
  }
  return out.filter((iv) => pieceLength(curve, iv.from, iv.to) > MIN_PIECE);
}

/** The index of the piece nearest a point: the piece under the pointer. -1 when there are no pieces. */
export function nearestPiece(curve: Curve, pieces: readonly Interval[], at: Vec2): number {
  let best = -1;
  let bestDist = Infinity;
  pieces.forEach((iv, i) => {
    const d = distanceToCurve(pieceCurve(curve, iv.from, iv.to), at);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  });
  return best;
}

/** Which end of a line or arc an extension leaves from. */
export type EndSide = 'start' | 'end';

/** The end of a line or arc nearest a point. */
export function nearestEnd(curve: LineCurve | ArcCurve, at: Vec2): EndSide {
  const s = curve.kind === 'line' ? curve.a : polar(curve.c, curve.r, curve.a0);
  const e = curve.kind === 'line' ? curve.b : polar(curve.c, curve.r, curve.a0 + curve.sweep);
  return dist(at, s) <= dist(at, e) ? 'start' : 'end';
}

/** Where the end of a line or arc meets the nearest other curve beyond it. */
export interface ExtendHit {
  readonly point: Vec2;
  /** How far the end moves, in mm along the curve. */
  readonly length: number;
  /** How far an arc's end sweeps, in radians. Equal to length / radius for an arc; zero for a line. */
  readonly angle: number;
}

/** Where the end of a line or arc runs into the nearest other curve beyond it. Null when nothing lies ahead. */
export function extendHit(curve: LineCurve | ArcCurve, side: EndSide, others: readonly Curve[]): ExtendHit | null {
  let best: ExtendHit | null = null;
  const consider = (point: Vec2, length: number, angle: number) => {
    if (length <= MIN_PIECE) return;
    if (!best || length < best.length) best = { point, length, angle };
  };
  if (curve.kind === 'line') {
    const from = side === 'end' ? curve.b : curve.a;
    const dir = unit(side === 'end' ? sub(curve.b, curve.a) : sub(curve.a, curve.b));
    const ray: LineCurve = { kind: 'line', a: from, b: { x: from.x + dir.x * FAR, y: from.y + dir.y * FAR } };
    for (const other of others) {
      for (const p of curveIntersections(ray, other)) consider(p, dot(sub(p, from), dir), 0);
    }
    return best;
  }
  // An arc is walked on its full circle, from the end, in the direction that leaves the arc.
  const circle: Curve = { kind: 'circle', c: curve.c, r: curve.r };
  const endAngle = side === 'end' ? curve.a0 + curve.sweep : curve.a0;
  for (const other of others) {
    for (const p of curveIntersections(circle, other)) {
      const angle = angleOf(sub(p, curve.c));
      const along = side === 'end' ? ccwSweep(endAngle, angle) : ccwSweep(angle, endAngle);
      consider(p, along * curve.r, along);
    }
  }
  return best;
}

/** The added part of an extension, from the old end to the hit (for the preview). */
export function extensionPiece(curve: LineCurve | ArcCurve, side: EndSide, hit: ExtendHit): LineCurve | ArcCurve {
  if (curve.kind === 'line') {
    return side === 'end' ? { kind: 'line', a: curve.b, b: hit.point } : { kind: 'line', a: hit.point, b: curve.a };
  }
  const a0 = side === 'end' ? curve.a0 + curve.sweep : curve.a0 - hit.angle;
  return { kind: 'arc', c: curve.c, r: curve.r, a0, sweep: hit.angle };
}

/** The whole curve after an extension, from its new start to its new end. */
export function extendedCurve(curve: LineCurve | ArcCurve, side: EndSide, hit: ExtendHit): LineCurve | ArcCurve {
  if (curve.kind === 'line') {
    return side === 'end' ? { kind: 'line', a: curve.a, b: hit.point } : { kind: 'line', a: hit.point, b: curve.b };
  }
  const a0 = side === 'end' ? curve.a0 : curve.a0 - hit.angle;
  return { kind: 'arc', c: curve.c, r: curve.r, a0, sweep: curve.sweep + hit.angle };
}
