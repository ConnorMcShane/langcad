// Regeneration of Sweep (P7-02). Each profile region of the sketch is swept along a path in its own kernel step, and the
// sweeps are joined (or made a new body), as an extrude does. The path is one of: sketch curves of one sketch, joined end to
// end in the order given (lines, arcs and splines), or the helix feature's curve. Everything is in model coordinates.

import { ANGLE, edgeKeyFromFaces, type Id, localToModel, type PlaneFrame, type SketchEntity, type SweepFeature, type TopoRef, type V3 } from '@cad/language';
import { isKernelFailure, type KernelOp, type KernelResult, type ProfileCurve, type ProfileRegion, type SubshapeAddr, type SweepPathSpec, type SweepSegmentSpec } from '../../contracts/kernel';
import { FeatureFailure, fail, resolveAll, scalar, type EvalContext, type Outcome } from '../step-context';
import { applyCreation, booleanStep, solidOf, sweepRegions, type Solid } from '../solids';
import { selectProfiles, type SelectedProfile } from '../selected-profiles';
import { helixSpec, helixStartDirection } from './helix';
import { kernelWords } from './creation-errors';
import { refuseUnsewn } from '../step-context';
import { EMPTY_TRACKED, type TrackedShape } from '../../provenance/provenance';
import type { BodyState } from '../types';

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
export function sweepPathOf(f: SweepFeature, ctx: EvalContext): Exclude<SweepPathSpec, { kind: 'edges' }> {
  const owner = `sweep "${f.name}"`;
  const p = f.path;
  if (p.kind === 'helix') {
    const h = ctx.features.get(p.featureId);
    if (!h || h.kind !== 'helix') throw fail('PATH_NOT_HELIX', `${owner}: its path is not a helix any more. Pick a helix feature.`);
    return { kind: 'helix', ...helixSpec(h, ctx) };
  }
  if (p.kind === 'edges') throw fail('PATH_EDGES', `${owner}: the path of body edges is read by edgePathOf, not as a sketch path.`);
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
    } else if (c.kind === 'ellipse') {
      for (let i = 0; i < SAMPLES; i++) {
        const t = (2 * Math.PI * i) / SAMPLES;
        const x = c.majorRadius * Math.cos(t), y = c.minorRadius * Math.sin(t);
        pts.push({ x: c.center[0] + x * Math.cos(c.rotation) - y * Math.sin(c.rotation), y: c.center[1] + x * Math.sin(c.rotation) + y * Math.cos(c.rotation) });
      }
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
  if (f.path.kind === 'edges') return evalEdgeSweep(f, ctx, selectProfiles(f.profiles, ctx));
  return { state: { state: 'ok' }, out: await applyCreation(f, await sweepSolid(f, ctx), ctx) };
}

/** The solid of a sweep along sketch curves or a helix, not yet combined with a body. */
export async function sweepSolid(f: SweepFeature, ctx: EvalContext): Promise<Solid> {
  const sel = selectProfiles(f.profiles, ctx);
  const path = sweepPathOf(f, ctx);
  const owner = `sweep "${f.name}"`;
  const start: V3 = path.kind === 'chain' ? path.start : helixStart(path);
  for (const r of sel.regions) checkProfileOnStart(r, sel.frame, start, owner);
  const twist = f.twist === undefined ? 0 : scalar(f.twist, ANGLE, ctx.values);
  const joints = f.corner === 'round' && path.kind === 'chain' ? sharpJoints(path, owner) : undefined;
  const roundCircles = joints !== undefined && joints.length > 0 && sel.regions.some(isCircleRegion);
  const mitred = (region: ProfileRegion): KernelOp => ({
    op: 'sweep',
    frame: sel.frame,
    region,
    path,
    orientation: f.orientation,
    corner: f.corner,
    ...(twist !== 0 ? { twist } : {}),
  });
  let created: Solid | undefined;
  try {
    for (const r of sel.regions) {
      const one = roundCircles && isCircleRegion(r)
        ? await roundCircleSolid(f, ctx, sel.frame, r, path as Extract<SweepPathSpec, { kind: 'chain' }>, joints!, twist, owner)
        : await sweepRegions(f.id, [sweepableRegion(r)], ctx, (region) => (
          // A circle with no sharp corner is swept mitred: the round join acts only at a corner.
          isCircleRegion(r) && f.corner === 'round' ? { ...mitred(region), corner: 'mitre' } : mitred(region)
        ));
      created = created === undefined ? one : await booleanStep(ctx, f.id, 'fuse', created, one);
    }
  } catch (err: unknown) {
    if (isKernelFailure(err)) throw kernelWords(err, f.name, 'The sweep');
    throw err;
  }
  if (created === undefined) throw fail('NO_PROFILE', 'the profile has no regions');
  return created;
}

/**
 * The body that holds the edges of an edge path, and the addresses of those edges in it (P7-06). The edges are referenced by
 * topology, so they are found again on the body each time: a changed size keeps them, and an edge that an earlier step removed
 * is refused in words. The body is the one the first edge resolves on; every other edge must resolve on that body too.
 */
export function edgePathOf(f: SweepFeature, ctx: EvalContext): { body: BodyState; edges: SubshapeAddr[] } {
  const owner = `sweep "${f.name}"`;
  if (f.path.kind !== 'edges') throw fail('PATH_NOT_EDGES', `${owner}: its path is not a set of edges.`);
  const refs: readonly TopoRef[] = f.path.edges;
  if (refs.length === 0) throw fail('PATH_EMPTY', `${owner}: the path has no edges. Pick the edges of the body in the view.`);
  const lost = `${owner}: an edge of its path is not in the body any more, because an earlier step removed, split or changed it, or the body was deleted. Pick the edges again.`;
  const body = bodyHolding(refs[0]!, ctx);
  if (!body) throw fail('EDGE_LOST', lost);
  const plain = refuseUnsewn(body, `The sweep "${f.name}"`);
  let indices: number[];
  try {
    indices = resolveAll(refs, plain.tracked, ctx.resolve);
  } catch (err: unknown) {
    // A reference that is lost or ambiguous is refused in words, naming the sweep: an earlier step removed or split the edge.
    if (err instanceof FeatureFailure && err.state.state === 'referenceIssue') {
      throw fail('EDGE_LOST', lost);
    }
    throw err;
  }
  return { body: plain, edges: indices.map((index) => ({ input: 0, kind: 'edge' as const, index })) };
}

/** The body, as the feature sees it, on which a topology reference resolves; undefined when none holds it. */
function bodyHolding(ref: TopoRef, ctx: EvalContext): BodyState | undefined {
  const out = ctx.upstream(ref.featureId);
  if (!out) return undefined;
  for (const bodyId of out.bodies.keys()) {
    const body = ctx.bodyFor(bodyId);
    if (!body) continue;
    try {
      resolveAll([ref], body.tracked, ctx.resolve);
      return body;
    } catch {
      // This body does not hold the reference; another may.
    }
  }
  return undefined;
}

/**
 * A sweep along the edges of a body (P7-06). The body is the sweep's input 0 and the kernel orders the edges into one chain
 * and starts the sweep where the profile sits. Each region is one kernel step, and the sweeps join as an extrude's do. The
 * history's path input is the body, which follows the profile in the input list (see trackShape).
 */
async function evalEdgeSweep(f: SweepFeature, ctx: EvalContext, sel: SelectedProfile): Promise<Outcome> {
  const owner = `sweep "${f.name}"`;
  const { body, edges } = edgePathOf(f, ctx);
  if (f.corner === 'round' && sel.regions.some(isCircleRegion)) {
    throw fail('ROUND_EDGES_CIRCLE', `${owner}: a round profile with round corners cannot follow body edges yet, because the round corner of a circle is built on sketch paths only. Use a mitred corner, or a square profile.`);
  }
  const twist = f.twist === undefined ? 0 : scalar(f.twist, ANGLE, ctx.values);
  const path: SweepPathSpec = { kind: 'edges', edges };
  let created: Solid | undefined;
  try {
    for (const r of sel.regions) {
      const result = await ctx.kernel({
        op: 'sweep',
        frame: sel.frame,
        region: sweepableRegion(r),
        path,
        orientation: f.orientation,
        corner: f.corner,
        ...(twist !== 0 ? { twist } : {}),
      }, [body.token]);
      const one = namedBySweep(f.id, result, solidOf(f.id, result, edgeInputs(body.tracked)));
      created = created === undefined ? one : await booleanStep(ctx, f.id, 'fuse', created, one);
    }
  } catch (err: unknown) {
    if (isKernelFailure(err)) throw kernelWords(err, f.name, 'The sweep');
    throw err;
  }
  if (created === undefined) throw fail('NO_PROFILE', 'the profile has no regions');
  return { state: { state: 'ok' }, out: await applyCreation(f, created, ctx) };
}

/**
 * The sides of an edge sweep carry the kernel's own labels (the profile segment and the path edge, `lat:<profile>/c<k>`), so
 * each side keeps its own name. Generated keys would name every side of one body edge alike, which a reference could not tell
 * apart. Edges are renamed from their two faces, as the provenance does. Only the edge sweep does this.
 */
function namedBySweep(featureId: Id, result: KernelResult, solid: Solid): Solid {
  const faceKeys = result.faces.map((face, i) => (face.origin !== undefined ? `${featureId}/${face.origin}` : solid.tracked.items.find((t) => t.kind === 'face' && t.index === i)?.key));
  const items = solid.tracked.items.map((item) => {
    if (item.kind === 'face') return { ...item, key: faceKeys[item.index] ?? item.key };
    const e = result.edges[item.index];
    const [a, b] = e?.faces ?? [];
    if (a === undefined || b === undefined || faceKeys[a] === undefined || faceKeys[b] === undefined) return item;
    return { ...item, key: edgeKeyFromFaces(faceKeys[a]!, faceKeys[b]!) };
  });
  return { ...solid, tracked: { items, aliases: solid.tracked.aliases } };
}

/**
 * The tracked inputs of an edge sweep's kernel step, as the history numbers them: the profile is input 0 (it has no tracked
 * topology of its own), and the body, which gives the path, is input 1 (the path's input index, one past the profiles).
 */
function edgeInputs(body: TrackedShape): TrackedShape[] {
  return [EMPTY_TRACKED, body];
}

/** A region whose loops are all full circles: the case a round corner cannot be swept as one kernel op. */
function isCircleRegion(r: ProfileRegion): boolean {
  return r.outer.length === 1 && r.outer[0]!.kind === 'circle' && r.holes.every((h) => h.length === 1 && h[0]!.kind === 'circle');
}

const dot3 = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add3 = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale3 = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const len3 = (a: V3): number => Math.sqrt(dot3(a, a));
const unit3 = (a: V3): V3 => scale3(a, 1 / len3(a));

/** Angles below this (radians) between two tangents are the same direction: the path is smooth there. */
const SHARP_ANGLE = 1e-6;

interface Joint {
  readonly point: V3;
  readonly tIn: V3;
  readonly tOut: V3;
}

interface RoundPiece {
  readonly start: V3;
  readonly segments: SweepSegmentSpec[];
}

/**
 * The path cut at its sharp corners. Each piece is smooth, so the kernel sweeps it with no corner inside. Returns
 * undefined when the path has no sharp corner. Splines at a corner are refused: their tangents are not computed here.
 */
function sharpJoints(path: Extract<SweepPathSpec, { kind: 'chain' }>, owner: string): Joint[] | undefined {
  // One curve on its own has no corner, whatever its kind.
  if (path.segments.length === 1) return undefined;
  const out: Joint[] = [];
  let cur: V3 = path.start;
  let prevT: V3 | undefined;
  for (const seg of path.segments) {
    const ends = segmentEnds(cur, seg, owner);
    if (prevT !== undefined) {
      const c = Math.min(1, Math.max(-1, dot3(prevT, ends.tStart)));
      if (Math.acos(c) > SHARP_ANGLE) {
        if (c < -1 + 1e-9) throw fail('PATH_REVERSES', `${owner}: the path turns back on itself at a corner, so a round corner has no solid to make there. Use a mitred corner or change the path.`);
        out.push({ point: cur, tIn: prevT, tOut: ends.tStart });
      }
    }
    prevT = ends.tEnd;
    cur = ends.end;
  }
  return out.length === 0 ? undefined : out;
}

/** The end point and tangents of one path segment, measured from `from`. */
function segmentEnds(from: V3, seg: SweepSegmentSpec, owner: string): { end: V3; tStart: V3; tEnd: V3 } {
  if (seg.kind === 'line') {
    const t = unit3(sub3(seg.to, from));
    return { end: seg.to, tStart: t, tEnd: t };
  }
  if (seg.kind === 'spline') throw fail('ROUND_SPLINE', `${owner}: a round corner next to a spline is not supported. Use a mitred corner, or a path of lines and arcs.`);
  // The arc through from, via and to: its centre, then the tangent at each end in the direction of travel.
  const b = sub3(seg.via, from);
  const c = sub3(seg.to, from);
  const bxc = cross3(b, c);
  const d = 2 * dot3(bxc, bxc);
  if (d < 1e-20) throw fail('ARC_STRAIGHT', `${owner}: an arc of the path is straight, so it has no radius. Pick three distinct points for it.`);
  const centreRel = scale3(cross3(sub3(scale3(c, dot3(b, b)), scale3(b, dot3(c, c))), bxc), 1 / d);
  const centre = add3(from, centreRel);
  const n = unit3(cross3(sub3(from, centre), sub3(seg.via, centre)));
  return {
    end: seg.to,
    tStart: unit3(cross3(n, sub3(from, centre))),
    tEnd: unit3(cross3(n, sub3(seg.to, centre))),
  };
}

/**
 * A circle profile swept round a path with sharp corners. The kernel cannot make a round join for a circular section
 * (its transition leaves an edge with one face), so the solid is built from parts it can make: each smooth piece swept
 * on its own, the outer lune at each corner (a half-disc revolved through the turn), all fused. A hole is built the same
 * way and cut out. For a circle centred on the path the lune is the sphere wedge of the corner; a 90 degree turn adds
 * (2/3)·r³·θ, which is 9π for a radius of 3.
 */
async function roundCircleSolid(
  f: SweepFeature,
  ctx: EvalContext,
  frame: PlaneFrame,
  region: ProfileRegion,
  path: Extract<SweepPathSpec, { kind: 'chain' }>,
  joints: readonly Joint[],
  twist: number,
  owner: string,
): Promise<Solid> {
  if (twist !== 0) throw fail('ROUND_TWIST', `${owner}: a twisted circle around a round corner is not supported. Set the twist to 0, or use a mitred corner.`);
  const loops = [region.outer, ...region.holes].map((l) => l[0] as Extract<ProfileCurve, { kind: 'circle' }>);
  for (const loop of loops) {
    const centre = localToModel(frame, [loop.center[0], loop.center[1]]);
    if (len3(sub3(centre, path.start)) > 1e-5) {
      throw fail('ROUND_OFF_CENTRE', `${owner}: a round corner needs the circle centred on the path start, and it is not. Move the circle onto the path start, or use a mitred corner.`);
    }
  }
  const pieces = pieceOf(path, joints);
  const outer = await loopSolid(f, ctx, loops[0]!, pieces, joints, owner);
  let solid = outer;
  for (const hole of loops.slice(1)) {
    const h = await loopSolid(f, ctx, hole, pieces, joints, owner);
    solid = await booleanStep(ctx, f.id, 'cut', solid, h);
  }
  return solid;
}

/** The path cut at its joints, one piece per run of smooth segments. */
function pieceOf(path: Extract<SweepPathSpec, { kind: 'chain' }>, joints: readonly Joint[]): RoundPiece[] {
  const cuts = new Set(joints.map((j) => j.point.map((x) => x.toFixed(9)).join(',')));
  const pieces: RoundPiece[] = [];
  let cur: V3 = path.start;
  let piece: RoundPiece = { start: cur, segments: [] };
  for (const seg of path.segments) {
    const seg2 = seg;
    const end = segmentEnds(cur, seg2, '').end;
    piece.segments.push(seg2);
    cur = end;
    if (cuts.has(end.map((x) => x.toFixed(9)).join(','))) {
      pieces.push(piece);
      piece = { start: cur, segments: [] };
    }
  }
  if (piece.segments.length > 0) pieces.push(piece);
  return pieces;
}

/** One loop of a circle profile, built as its pieces and lunes fused together. */
async function loopSolid(
  f: SweepFeature,
  ctx: EvalContext,
  loop: Extract<ProfileCurve, { kind: 'circle' }>,
  pieces: readonly RoundPiece[],
  joints: readonly Joint[],
  owner: string,
): Promise<Solid> {
  const radius = loop.radius;
  const label = loop.label;
  let acc: Solid | undefined;
  const join = async (s: Solid): Promise<void> => {
    acc = acc === undefined ? s : await booleanStep(ctx, f.id, 'fuse', acc, s);
  };
  for (const [i, piece] of pieces.entries()) {
    const t = pieceTangent(piece, owner);
    const frame = frameAt(piece.start, t);
    const region: ProfileRegion = { outer: splitCircle([{ kind: 'circle', label: `${label}:p${i}`, center: [0, 0], radius }]), holes: [] };
    const r = await ctx.kernel({ op: 'sweep', frame, region, path: { kind: 'chain', start: piece.start, segments: piece.segments }, orientation: f.orientation, corner: 'mitre' }, []);
    await join(solidOf(f.id, r, []));
  }
  for (const [i, j] of joints.entries()) {
    const u = unit3(scale3(sub3(j.tOut, scale3(j.tIn, dot3(j.tOut, j.tIn))), -1));
    const axis = unit3(cross3(j.tIn, j.tOut));
    const theta = Math.acos(Math.min(1, Math.max(-1, dot3(j.tIn, j.tOut))));
    const lune: ProfileRegion = {
      outer: [
        { kind: 'arc', label: `${label}:lune${i}`, center: [0, 0], radius, startAngle: 0, sweep: Math.PI },
        { kind: 'line', label: `${label}:lune${i}:e`, start: [-radius, 0], end: [radius, 0] },
      ],
      holes: [],
    };
    const r = await ctx.kernel({
      op: 'revolve',
      frame: { origin: j.point, xDir: axis, normal: cross3(axis, u) },
      region: lune,
      axisOrigin: j.point,
      axisDir: axis,
      angle: theta,
    }, []);
    await join(solidOf(f.id, r, []));
  }
  if (acc === undefined) throw fail('NO_PROFILE', `${owner}: the circle has no sweep`);
  return acc;
}

/** The tangent of a piece where it starts: the first segment's tangent. */
function pieceTangent(piece: RoundPiece, owner: string): V3 {
  return segmentEnds(piece.start, piece.segments[0]!, owner).tStart;
}

/** A plane at `origin` whose normal is `normal`: the profile plane of a piece. */
function frameAt(origin: V3, normal: V3): PlaneFrame {
  const helper: V3 = Math.abs(normal[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  return { origin, xDir: unit3(cross3(normal, helper)), normal };
}

/** A helix's start point: origin + radius * the axis's X direction (the kernel starts the helix there). */
function helixStart(h: Extract<SweepPathSpec, { kind: 'helix' }>): V3 {
  const x = helixStartDirection(h.axis);
  return [h.origin[0] + h.radius * x[0], h.origin[1] + h.radius * x[1], h.origin[2] + h.radius * x[2]];
}
