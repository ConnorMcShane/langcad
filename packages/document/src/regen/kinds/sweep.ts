// Regeneration of Sweep (P7-02). Each profile region of the sketch is swept along a path in its own kernel step, and the
// sweeps are joined (or made a new body), as an extrude does. The path is one of: sketch curves of one sketch, joined end to
// end in the order given (lines, arcs and splines), or the helix feature's curve. Everything is in model coordinates.

import { isKernelFailure, type KernelOp, type PlaneFrame, type ProfileCurve, type ProfileRegion, type SweepPathSpec, type SweepSegmentSpec, type V3 } from '../../contracts/kernel';
import { ANGLE } from '../../expr';
import type { SketchEntity, SweepFeature, Id } from '../../schema/types';
import { localToModel } from '../frames';
import { applyCreation, fail, scalar, selectProfiles, sweepRegions, type EvalContext, type Outcome } from '../features';
import { helixSpec, helixStartDirection } from './helix';
import { kernelWords } from './creation-errors';

type V2 = { readonly x: number; readonly y: number };

/** One curve of a path in sketch coordinates. `pts` runs from its start to its end (a spline's control points, in order). */
interface Piece {
  readonly id: Id;
  readonly kind: 'line' | 'arc' | 'spline';
  readonly pts: readonly V2[];
  /** An arc's point halfway along it, from its start to its end. */
  readonly via?: V2;
}

const JOIN_TOL = 1e-5;

function same(p: V2, q: V2): boolean {
  return Math.hypot(p.x - q.x, p.y - q.y) <= JOIN_TOL;
}

function reversed(p: Piece): Piece {
  return { ...p, pts: [...p.pts].reverse() };
}

function startOf(p: Piece): V2 {
  return p.pts[0]!;
}

function endOf(p: Piece): V2 {
  return p.pts[p.pts.length - 1]!;
}

/**
 * The pieces of a chain, joined end to end in the order given. The first piece is turned so that the second joins its end; each
 * later piece is turned as it needs to join. A piece that does not join is refused by name. A chain that closes on its start is
 * refused: a sweep path must be open (the kernel refuses a closed one too, with its own words).
 */
export function chainOf(pieces: readonly Piece[], owner: string): Piece[] {
  if (pieces.length === 0) throw fail('PATH_EMPTY', `${owner}: the path has no curves. Pick the sketch curves of the path.`);
  const list = [...pieces];
  if (list.length >= 2) {
    const [a, b] = list as [Piece, Piece];
    const joins = same(endOf(a), startOf(b)) || same(endOf(a), endOf(b));
    if (!joins && (same(startOf(a), startOf(b)) || same(startOf(a), endOf(b)))) list[0] = reversed(a);
  }
  const chain: Piece[] = [list[0]!];
  let tip = endOf(chain[0]!);
  for (let i = 1; i < list.length; i++) {
    let p = list[i]!;
    if (same(tip, startOf(p))) {
      // in order
    } else if (same(tip, endOf(p))) {
      p = reversed(p);
    } else {
      throw fail('PATH_NOT_JOINED', `${owner}: the path curves do not join end to end. Curve ${i + 1} does not meet the curve before it. Pick curves that form one chain.`);
    }
    chain.push(p);
    tip = endOf(p);
  }
  if (chain.length > 1 && same(endOf(chain[chain.length - 1]!), startOf(chain[0]!))) {
    throw fail('PATH_CLOSED', `${owner}: the path closes on its own start. A sweep needs an open path.`);
  }
  return chain;
}

/** The arc's point halfway along it, going counter-clockwise from its start to its end (the sketch's arc direction). */
export function arcMidpoint(center: V2, radius: number, start: V2, end: V2): V2 {
  const a0 = Math.atan2(start.y - center.y, start.x - center.x);
  let sweep = Math.atan2(end.y - center.y, end.x - center.x) - a0;
  while (sweep < 0) sweep += 2 * Math.PI;
  while (sweep >= 2 * Math.PI) sweep -= 2 * Math.PI;
  const mid = a0 + sweep / 2;
  return { x: center.x + radius * Math.cos(mid), y: center.y + radius * Math.sin(mid) };
}

/** The pieces of the sketch curves, in sketch coordinates, in the order given. */
function piecesOf(ids: readonly Id[], sketch: PathSketch, owner: string): Piece[] {
  const out: Piece[] = [];
  for (const id of ids) {
    const e: SketchEntity | undefined = sketch.entities.find((x) => x.id === id);
    if (!e) throw fail('PATH_LOST', `${owner}: a path curve is not in its sketch any more. Pick the curves again.`);
    if (e.construction) throw fail('PATH_CONSTRUCTION', `${owner}: a construction curve cannot be a path. Pick a solid curve.`);
    const pt = (pid: Id): V2 => {
      const p = sketch.points[pid];
      if (!p) throw fail('PATH_UNSOLVED', `${owner}: the sketch has no solved point for a path curve`);
      return { x: p.x, y: p.y };
    };
    switch (e.kind) {
      case 'line':
        out.push({ id, kind: 'line', pts: [pt(e.start), pt(e.end)] });
        break;
      case 'arc': {
        const r = sketch.radii[id];
        if (r === undefined) throw fail('PATH_UNSOLVED', `${owner}: the sketch has no solved radius for a path arc`);
        const c = pt(e.center);
        const s = pt(e.start);
        const t = pt(e.end);
        if (same(s, t)) throw fail('PATH_DEGENERATE', `${owner}: an arc of the path has no length. Give it a sweep.`);
        out.push({ id, kind: 'arc', pts: [s, t], via: arcMidpoint(c, r, s, t) });
        break;
      }
      case 'spline':
        out.push({ id, kind: 'spline', pts: e.controlPoints.map(pt) });
        break;
      case 'circle':
        throw fail('PATH_CLOSED', `${owner}: a full circle cannot be a sweep path, because it closes on itself. Use arcs or lines.`);
      default:
        throw fail('PATH_NOT_CURVE', `${owner}: a point cannot be a sweep path. Pick the curves.`);
    }
  }
  return out;
}

/** What a path needs of its sketch: the curves, the solved points and the solved radii. */
interface PathSketch {
  readonly entities: readonly SketchEntity[];
  readonly points: Readonly<Record<Id, { readonly x: number; readonly y: number }>>;
  readonly radii: Readonly<Record<Id, number>>;
}

/** The sweep path in model coordinates, from its stored form. Sketch curves are read on the sketch's own plane. */
export function sweepPathOf(f: SweepFeature, ctx: EvalContext): SweepPathSpec {
  const owner = `sweep "${f.name}"`;
  const p = f.path;
  if (p.kind === 'helix') {
    const h = ctx.features.get(p.featureId);
    if (!h || h.kind !== 'helix') throw fail('PATH_NOT_HELIX', `${owner}: its path is not a helix any more. Pick a helix feature.`);
    return { kind: 'helix', ...helixSpec(h, ctx) };
  }
  if (p.kind === 'edges') throw fail('PATH_EDGES', `${owner}: a path made of body edges is not built yet. Use sketch curves or a helix.`);
  const feature = ctx.features.get(p.sketchId);
  const out = ctx.upstream(p.sketchId)?.sketch;
  if (!feature || feature.kind !== 'sketch' || !out) throw fail('PATH_LOST', `${owner}: the sketch of its path is not in the model any more.`);
  const sketch: PathSketch = { entities: feature.entities, points: out.points, radii: out.radii ?? {} };
  const pieces = chainOf(piecesOf(p.curves, sketch, owner), owner);
  const toModel = (q: V2): V3 => localToModel(out.frame, [q.x, q.y]);
  const segments: SweepSegmentSpec[] = pieces.map((piece) => {
    const label = piece.id;
    if (piece.kind === 'line') return { kind: 'line', to: toModel(endOf(piece)), label };
    if (piece.kind === 'arc') return { kind: 'arc', via: toModel(piece.via!), to: toModel(endOf(piece)), label };
    return { kind: 'spline', through: piece.pts.slice(1).map(toModel), label };
  });
  return { kind: 'chain', start: toModel(startOf(pieces[0]!)), segments };
}

/**
 * A full circle as two half-circle arcs. A swept circle leaves a seam edge that one face meets twice, and the kernel requires
 * every edge of a sweep to meet two faces, so a circle is swept as two arcs (labelled `<label>:1` and `<label>:2`).
 */
export function splitCircle(curves: readonly ProfileCurve[]): ProfileCurve[] {
  const [only] = curves;
  if (curves.length !== 1 || only?.kind !== 'circle') return [...curves];
  const { center, radius, label } = only;
  return [
    { kind: 'arc', label: `${label}:1`, center, radius, startAngle: 0, sweep: Math.PI },
    { kind: 'arc', label: `${label}:2`, center, radius, startAngle: Math.PI, sweep: Math.PI },
  ];
}

/** The region as the kernel sweeps it: each circular loop split into two arcs. */
export function sweepableRegion(r: ProfileRegion): ProfileRegion {
  return { outer: splitCircle(r.outer), holes: r.holes.map(splitCircle) };
}

const SAMPLES = 64;

/** A loop as a polygon in plane coordinates (arcs and splines sampled). */
function polygonOf(curves: readonly ProfileCurve[]): V2[] {
  const pts: V2[] = [];
  for (const c of curves) {
    if (c.kind === 'line') pts.push({ x: c.start[0], y: c.start[1] });
    else if (c.kind === 'arc') {
      for (let i = 0; i < SAMPLES; i++) {
        const a = c.startAngle + (c.sweep * i) / SAMPLES;
        pts.push({ x: c.center[0] + c.radius * Math.cos(a), y: c.center[1] + c.radius * Math.sin(a) });
      }
    } else if (c.kind === 'spline') {
      for (const p of c.points) pts.push({ x: p[0], y: p[1] });
    } else {
      for (let i = 0; i < SAMPLES; i++) {
        const a = (2 * Math.PI * i) / SAMPLES;
        pts.push({ x: c.center[0] + c.radius * Math.cos(a), y: c.center[1] + c.radius * Math.sin(a) });
      }
    }
  }
  return pts;
}

function insidePolygon(poly: readonly V2[], p: V2): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function distanceToPolygon(poly: readonly V2[], p: V2): number {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
    best = Math.min(best, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
  }
  return best;
}

/** Tolerance for "on the profile" and "in the plane" (mm). */
const COVER_TOL = 1e-6;

/**
 * The profile must lie in the plane of the path's start and cover that start (inside the outer loop, or on it). A profile off the
 * start would give an open solid, which the kernel reports in its own words, so the regeneration says it first, in plain words.
 */
export function checkProfileOnStart(region: ProfileRegion, frame: PlaneFrame, start: V3, owner: string): void {
  const dx = start[0] - frame.origin[0];
  const dy = start[1] - frame.origin[1];
  const dz = start[2] - frame.origin[2];
  const along = dx * frame.normal[0] + dy * frame.normal[1] + dz * frame.normal[2];
  if (Math.abs(along) > COVER_TOL) {
    throw fail('PROFILE_NOT_AT_START', `${owner}: the profile is not in the plane where the path starts. Put the profile's sketch on the plane through the start of the path.`);
  }
  const n = frame.normal;
  const x = frame.xDir;
  const yDir: V3 = [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]];
  const p: V2 = { x: dx * x[0] + dy * x[1] + dz * x[2], y: dx * yDir[0] + dy * yDir[1] + dz * yDir[2] };
  const poly = polygonOf(region.outer);
  if (!insidePolygon(poly, p) && distanceToPolygon(poly, p) > COVER_TOL) {
    throw fail('PROFILE_NOT_AT_START', `${owner}: the profile does not cover the start of the path. Move the profile onto the start, or start the path inside the profile.`);
  }
}

export async function evalSweep(f: SweepFeature, ctx: EvalContext): Promise<Outcome> {
  const sel = selectProfiles(f.profiles, ctx);
  const path = sweepPathOf(f, ctx);
  const owner = `sweep "${f.name}"`;
  const start: V3 = path.kind === 'chain' ? path.start : helixStart(path);
  for (const r of sel.regions) checkProfileOnStart(r, sel.frame, start, owner);
  const twist = f.twist === undefined ? 0 : scalar(f.twist, ANGLE, ctx.values);
  const regions = sel.regions.map(sweepableRegion);
  const created = await sweepRegions(f.id, regions, ctx, (region): KernelOp => ({
    op: 'sweep',
    frame: sel.frame,
    region,
    path,
    orientation: f.orientation,
    corner: f.corner,
    ...(twist !== 0 ? { twist } : {}),
  })).catch((err: unknown) => {
    if (isKernelFailure(err)) throw kernelWords(err, f.name, 'The sweep');
    throw err;
  });
  return { state: { state: 'ok' }, out: await applyCreation(f, created, ctx) };
}

/** A helix's start point: origin + radius * the axis's X direction (the kernel starts the helix there). */
function helixStart(h: Extract<SweepPathSpec, { kind: 'helix' }>): V3 {
  const x = helixStartDirection(h.axis);
  return [h.origin[0] + h.radius * x[0], h.origin[1] + h.radius * x[1], h.origin[2] + h.radius * x[2]];
}
