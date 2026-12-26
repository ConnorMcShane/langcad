// The hole feature: each sketch point of the feature becomes one hole, cut from the target body in turn.
//
// A hole's cutter is one revolve of its half-section (hole-geometry.ts) about the hole axis, then one boolean cut.
// The axis is the sketch plane's normal, turned to point into the material unless `flip` is set. Every face the cut
// makes is named by the feature and the point's own key ("<feature>/gen:(<feature>/lat:<point>/wall)"), so a fillet on
// one hole's edge still finds it after the sizes or the number of other holes change.
//
// Failures keep their meaning: a hole that does not touch the body is HOLE_MISSES_BODY, not a silent success. A kernel
// failure names the hole and the likely cause.

import { ANGLE, type HoleFeature, type Id, LENGTH, localToModel, type PlaneFrame, type V3, yDirOf } from '@cad/language';
import { isKernelFailure, type ProfileCurve, type ShapeToken } from '../contracts/kernel';
import { trackShape, type TrackedShape } from '../provenance/provenance';
import { FeatureFailure, fail, positive, scalar, type EvalContext, type Outcome, refuseUnsewn } from './step-context';
import { plainReason } from './kernel-words';
import { bodyMissing } from './body-missing';
import { drillPointLength, holeCutProblem, holeCutSegments, type HoleCutSpec, type HoleHeadSpec } from './hole-geometry';
import type { BodyState } from './types';

/** How far outside the sketch plane a blind or through hole starts, when the plane is outside the material (mm). */
const START_MARGIN = 1;
/** Extra length beyond the far face of the body for a through hole (mm). */
const THROUGH_MARGIN = 1;
/** Material this thin behind the plane counts as none (mm). */
const NO_MATERIAL = 1e-6;
const FULL_TURN = 2 * Math.PI;

export interface HolePoint {
  /** Stable part of the face names, for example the sketch point id. Unique within one cut set. */
  readonly key: string;
  /** Sketch-plane coordinates of the centre (mm). */
  readonly x: number;
  readonly y: number;
}

export type HoleDepthSpec = { readonly kind: 'through' } | { readonly kind: 'blind'; readonly depth: number; readonly drillAngle?: number };

export interface HoleSetInput {
  /** The feature whose id the new faces carry. */
  readonly creatorId: Id;
  /** The feature's name, for messages. */
  readonly name: string;
  readonly target: BodyState;
  readonly frame: PlaneFrame;
  readonly points: readonly HolePoint[];
  readonly diameter: number;
  readonly depth: HoleDepthSpec;
  readonly head?: HoleHeadSpec;
  readonly flip: boolean;
  /** True when the sketch lies on a face of the body being cut: the material is then behind the face. */
  readonly onFace: boolean;
  /** Message prefix for the points, for example "instance 3 of 6". */
  readonly where?: (index: number) => string;
}

/** The side of the sketch plane the material is on, and how far the body reaches each way along the axis. */
export interface AxisExtent {
  /** +1 when the hole goes along +normal, -1 along -normal. */
  readonly sign: 1 | -1;
  /** Material beyond the plane along the hole axis (mm). Negative values mean the body is entirely behind the plane. */
  readonly ahead: number;
  /** Material on the far side of the plane, away from the hole axis (mm). */
  readonly behind: number;
}

/**
 * Where the body lies relative to the plane, along the normal (ADR-012 frames). On a face of the body the normal points out of the
 * material, so a hole goes along -normal, however far the rest of the body reaches the other way. On a free plane it goes to the side
 * the body reaches further along; ties go to -normal.
 */
export function axisExtent(frame: PlaneFrame, bounds: { readonly min: V3; readonly max: V3 }, flip: boolean, onFace: boolean): AxisExtent {
  const n = frame.normal;
  const o = frame.origin;
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (const x of [bounds.min[0], bounds.max[0]])
    for (const y of [bounds.min[1], bounds.max[1]])
      for (const z of [bounds.min[2], bounds.max[2]]) {
        const t = (x - o[0]) * n[0] + (y - o[1]) * n[1] + (z - o[2]) * n[2];
        lo = Math.min(lo, t);
        hi = Math.max(hi, t);
      }
  const materialSign: 1 | -1 = !onFace && hi > -lo ? 1 : -1;
  const sign: 1 | -1 = flip ? (materialSign === 1 ? -1 : 1) : materialSign;
  return sign === 1
    ? { sign, ahead: hi, behind: -lo }
    : { sign, ahead: -lo, behind: hi };
}

/** The frame's x axis and the hole axis, both unit: the profile plane contains the axis. */
function axisOf(frame: PlaneFrame, sign: 1 | -1): V3 {
  return [sign * frame.normal[0], sign * frame.normal[1], sign * frame.normal[2]];
}

/** Depth (mm) along the hole axis from the sketch plane to the cutter's end, for a through or a blind hole. */
function endDepth(depth: HoleDepthSpec, ext: AxisExtent): number {
  if (depth.kind === 'blind') return depth.depth;
  return Math.max(ext.ahead, 0) + THROUGH_MARGIN;
}

/** The cutter spec for one hole, from the set's numbers and the body's extent along the axis. */
export function cutSpecFor(input: Pick<HoleSetInput, 'diameter' | 'depth' | 'head'>, ext: AxisExtent): HoleCutSpec {
  const radius = input.diameter / 2;
  const start = ext.behind > NO_MATERIAL ? 0 : -START_MARGIN;
  const end = endDepth(input.depth, ext);
  const tip = input.depth.kind === 'blind' && input.depth.drillAngle !== undefined ? drillPointLength(radius, input.depth.drillAngle) : 0;
  return { radius, start, end, tip, ...(input.head ? { head: input.head } : {}) };
}

/** The revolve's section: each segment is labelled "lat:<key>/<role>", so the faces it makes carry the key. */
function sectionCurves(key: string, spec: HoleCutSpec): ProfileCurve[] {
  return holeCutSegments(spec).map((s) => ({ kind: 'line', label: `lat:${key}/${s.role}`, start: s.from, end: s.to }));
}

/**
 * Cuts every hole of the set from the target body, one at a time. Each cut must touch the body. Returns the body after
 * the last cut. Throws FeatureFailure for a hole that misses or cannot be built, and never leaves a token behind.
 */
/**
 * The checks and the cut geometry a hole set needs before any kernel call: its extent, its cut spec and its axis.
 * Throws FeatureFailure for a bad size, a bad head, or no material ahead of the plane.
 */
export function cutPlan(input: HoleSetInput): { ext: AxisExtent; spec: HoleCutSpec; axis: V3 } {
  if (input.depth.kind === 'blind' && !(input.depth.depth > 0)) throw fail('NON_POSITIVE', `hole "${input.name}": the depth must be greater than zero`);
  const ext = axisExtent(input.frame, input.target.bounds, input.flip, input.onFace);
  const spec = cutSpecFor(input, ext);
  const problem = holeCutProblem(spec);
  if (problem) throw fail(problem.code, `hole "${input.name}": ${problem.message}`);

  // No material ahead of the plane along the hole: nothing can be cut, whatever the point. Said before the kernel runs.
  if (ext.ahead <= NO_MATERIAL) {
    throw new FeatureFailure({
      state: 'error',
      code: 'HOLE_MISSES_BODY',
      message: input.onFace
        ? `hole "${input.name}" is flipped, so it goes away from the material. Its sketch lies on a face of the body: leave out the flip.`
        : `hole "${input.name}" does not touch the body: the body is not on the side of the sketch plane that the hole goes into. Flip the hole, or move the sketch plane.`,
      likelyCause: 'The hole points away from the material, or its sketch plane is outside the body.',
    });
  }
  return { ext, spec, axis: axisOf(input.frame, ext.sign) };
}

export async function cutHoleSet(input: HoleSetInput, ctx: EvalContext): Promise<BodyState> {
  const { spec, axis } = cutPlan(input);
  let acc: BodyState = input.target;
  for (let k = 0; k < input.points.length; k++) {
    const p = input.points[k]!;
    const centre = localToModel(input.frame, [p.x, p.y]);
    const label = input.where ? input.where(k) : `point ${k + 1} of ${input.points.length}`;
    const tool = await revolveCutter(input, p, centre, axis, spec, ctx);
    let cut;
    try {
      cut = await ctx.kernel({ op: 'boolean', kind: 'cut' }, [acc.token, tool.token]);
    } catch (err) {
      throw holeFailure(input.name, label, centre, err);
    }
    // The cutter touches the body when its side walls make faces in it. A coplanar contact at a face can make other
    // faces of the cutter appear, so only the walls decide.
    const touches = cut.history.some((m) => m.from.input === 1 && m.from.kind === 'face' && tool.walls.has(m.from.index) && m.relation !== 'deleted' && m.to.length > 0);
    if (!touches) {
      const inside = centre.every((v, i) => v >= acc.bounds.min[i]! - 1e-6 && v <= acc.bounds.max[i]! + 1e-6);
      const advice = inside
        ? 'The point is within the outer size of the body, but there is no material at that spot: an earlier cut took it away, or it is a gap between two shapes. Move the point to where the body is solid, or make that cut smaller.'
        : input.onFace ? `On this face the body reaches ${reachOnFace(input.frame, input.target.bounds)} in the sketch, and the point is at (${fmt(p.x)}, ${fmt(p.y)}). Move the point, or choose another face.` : 'Move the point or the sketch plane, or flip the hole.';
      throw new FeatureFailure({
        state: 'error',
        code: 'HOLE_MISSES_BODY',
        message: `hole "${input.name}" does not touch the body at ${label}, centre (${fmt(centre[0])}, ${fmt(centre[1])}, ${fmt(centre[2])}) mm: the hole would lie outside the material. ${advice}`,
        likelyCause: inside ? 'An earlier cut goes through the place of this hole.' : 'The sketch point or its plane is off the body, or the hole points away from the material.',
      });
    }
    acc = {
      bodyId: input.target.bodyId,
      token: cut.shape,
      sessionId: ctx.sessionId,
      tracked: trackShape(input.creatorId, cut, [acc.tracked, tool.tracked]),
      bounds: cut.bounds, solids: cut.solids, volume: cut.volume,
    };
  }
  return acc;
}

export interface Cutter {
  readonly token: ShapeToken;
  readonly tracked: TrackedShape;
  /** Positions of the cutter's side faces (the walls, not the caps), in the cutter's own face order. */
  readonly walls: ReadonlySet<number>;
}

export const WALL_ROLES: ReadonlySet<string> = new Set(['wall', 'counterbore-wall', 'countersink', 'drill-point']);

/** One hole's cutter: its section revolved a full turn about its axis. */
export async function revolveCutter(input: HoleSetInput, p: HolePoint, centre: V3, axis: V3, spec: HoleCutSpec, ctx: EvalContext): Promise<Cutter> {
  const frame: PlaneFrame = { origin: centre, xDir: axis, normal: input.frame.xDir };
  const r = await ctx.kernel(
    { op: 'revolve', frame, region: { outer: sectionCurves(p.key, spec), holes: [] }, axisOrigin: centre, axisDir: axis, angle: FULL_TURN },
    [],
  );
  const walls = new Set<number>();
  for (const face of r.faces) {
    const role = face.origin?.split('/').pop() ?? '';
    if (WALL_ROLES.has(role)) walls.add(face.index);
  }
  return { token: r.shape, tracked: trackShape(input.creatorId, r, []), walls };
}

function holeFailure(name: string, label: string, centre: V3, err: unknown): unknown {
  if (!isKernelFailure(err)) return err;
  const cause = (err as { likelyCause?: unknown }).likelyCause;
  return new FeatureFailure({
    state: 'error',
    code: 'KERNEL_FAILED',
    kernelCode: err.code,
    message: `hole "${name}" could not be cut at ${label}, centre (${fmt(centre[0])}, ${fmt(centre[1])}, ${fmt(centre[2])}) mm: ${plainReason((err as { reason?: unknown }).reason)}`,
    likelyCause:
      'The hole is too wide for the wall or the edge next to it, runs past another hole, or is at a tangent to a face. ' +
      'Reduce the diameter, move the point, or shorten the depth.' +
      (typeof cause === 'string' ? ` ${cause}` : ''),
  });
}

/** How far the body reaches in the sketch's own x and y, in words. */
function reachOnFace(frame: PlaneFrame, bounds: { readonly min: V3; readonly max: V3 }): string {
  const span = (dir: V3): string => {
    const at = (pick: (lo: number, hi: number) => number): number => [0, 1, 2].reduce((sum, k) => sum + pick((bounds.min[k]! - frame.origin[k]!) * dir[k]!, (bounds.max[k]! - frame.origin[k]!) * dir[k]!), 0);
    return `${fmt(at(Math.min))} to ${fmt(at(Math.max))}`;
  };
  return `x ${span(frame.xDir)} and y ${span(yDirOf(frame))}`;
}

function fmt(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}

/** A hole feature's geometry as numbers: its sketch frame, its points and its size, depth and head. */
export interface HoleGeometry {
  readonly frame: PlaneFrame;
  readonly points: readonly HolePoint[];
  readonly diameter: number;
  readonly depth: HoleDepthSpec;
  readonly head?: HoleHeadSpec;
  readonly flip: boolean;
  readonly onFace: boolean;
}

/** Reads a hole feature's inputs from its sketch and the expressions, checking each one. Throws FeatureFailure. */
export function holeGeometryOf(f: HoleFeature, ctx: EvalContext): HoleGeometry {
  if (f.sketchId === undefined || f.points === undefined) {
    throw fail('HOLE_PLACEMENT', `hole "${f.name}" has no sketch points. Place it on a sketch point, with its sketch on the face or plane it goes into.`);
  }
  if (f.points.length === 0) throw fail('NO_HOLE_POINTS', `hole "${f.name}" has no points. Pick at least one sketch point.`);
  const sketch = ctx.upstream(f.sketchId)?.sketch;
  if (!sketch) throw fail('PROFILE_UNAVAILABLE', `hole "${f.name}": its sketch ${f.sketchId} is not available`);

  const sketchFeature = ctx.features.get(f.sketchId);
  const entities = sketchFeature?.kind === 'sketch' ? sketchFeature.entities : [];
  const onFace = sketchFeature?.kind === 'sketch' && sketchFeature.plane.kind === 'face' && sketchFeature.plane.target === f.target;
  const points: HolePoint[] = f.points.map((id) => {
    const entity = entities.find((e) => e.id === id);
    if (!entity || entity.kind !== 'point') {
      throw fail('HOLE_POINT_MISSING', `hole "${f.name}" uses ${id}, which is not a point of sketch ${f.sketchId}`);
    }
    const solved = sketch.points[id];
    if (!solved) throw fail('HOLE_POINT_UNSOLVED', `hole "${f.name}": point ${id} has no solved position`);
    return { key: id, x: solved.x, y: solved.y };
  });

  const diameter = positive(f.diameter, LENGTH, ctx.values, 'hole diameter');
  const depth: HoleDepthSpec =
    f.depth.kind === 'through'
      ? { kind: 'through' }
      : {
          kind: 'blind',
          depth: positive(f.depth.depth, LENGTH, ctx.values, 'hole depth'),
          ...(f.depth.drillPointAngle !== undefined ? { drillAngle: angleOf(f, f.depth.drillPointAngle, ctx) } : {}),
        };
  const head = f.head ? headOf(f, ctx, diameter) : undefined;
  return { frame: sketch.frame, points, diameter, depth, ...(head ? { head } : {}), flip: f.flip === true, onFace };
}

/** The hole feature's own evaluation: its sketch points, its size and its depth, cut from its target body. */
export async function evalHole(f: HoleFeature, ctx: EvalContext): Promise<Outcome> {
  const geometry = holeGeometryOf(f, ctx);
  const input = ctx.bodyFor(f.target);
  if (!input) throw bodyMissing(ctx, f.id, f.target, `hole "${f.name}" has no body to cut: body ${f.target} is not available`);
  refuseUnsewn(input, `The hole "${f.name}"`);
  const body = await cutHoleSet({ creatorId: f.id, name: f.name, target: input, ...geometry }, ctx);
  return { state: { state: 'ok' }, out: { bodies: new Map([[body.bodyId, body]]) } };
}

function angleOf(f: HoleFeature, expr: { readonly expr: string }, ctx: EvalContext): number {
  const a = scalar(expr, ANGLE, ctx.values);
  if (!(a > 0 && a < Math.PI)) throw fail('HOLE_ANGLE', `hole "${f.name}": the drill point angle must be between 0 and 180 degrees`, { start: 0, end: expr.expr.length });
  return a;
}

function headOf(f: HoleFeature, ctx: EvalContext, diameter: number): HoleHeadSpec {
  const head = f.head!;
  if (head.kind === 'counterbore') {
    const cbDiameter = positive(head.diameter, LENGTH, ctx.values, 'counterbore diameter');
    const cbDepth = positive(head.depth, LENGTH, ctx.values, 'counterbore depth');
    if (!(cbDiameter > diameter)) throw fail('HOLE_HEAD_SIZE', `hole "${f.name}": the counterbore must be wider than the hole`);
    return { kind: 'counterbore', radius: cbDiameter / 2, depth: cbDepth };
  }
  const csDiameter = positive(head.diameter, LENGTH, ctx.values, 'countersink diameter');
  const included = scalar(head.angleDeg, ANGLE, ctx.values);
  if (!(included > 0 && included < Math.PI)) throw fail('HOLE_ANGLE', `hole "${f.name}": the countersink angle must be between 0 and 180 degrees`);
  if (!(csDiameter > diameter)) throw fail('HOLE_HEAD_SIZE', `hole "${f.name}": the countersink must be wider than the hole`);
  return { kind: 'countersink', radius: csDiameter / 2, halfAngle: included / 2 };
}
