// Per-feature evaluators. Each one reads its inputs from an EvalContext, asks the kernel or the
// solver for work through that context, and returns a state plus an optional output. Nothing here
// stores anything: caching, ordering and commits belong to the regenerator.

import type { Span } from '../core/diagnostics';
import { plainReason } from './kernel-words';
import { ExpressionError, type Env, ANGLE, LENGTH, type Dimension, evaluateQuantity, readsNames } from '../expr';
import { isKernelFailure, type Bounds, type BooleanKind, type KernelOp, type KernelResult, type PlaneFrame, type ProfileCurve, type ProfileRegion, type ShapeToken, type SubshapeAddr, type V3 } from '../contracts/kernel';
import { describeConstraint, conflictSentence, technicalDetail, TIME_LIMIT_SENTENCE, TOO_SLOW_SENTENCE, SOLVER_STOPPED_SENTENCE, unsolvedSentence } from './sketch-messages';
import { isSketchSolverFailure, isSketchUnsupported, type SolveOptions, type SolveRequest, type SolveResult, type SolverConstraintKind, type SolverEntity, type SolverConstraint } from '../contracts/solver';
import { canonicalJson } from '../core/canonical';
import { buildGraph, findCycles } from '../graph/graph';
import { evaluateParameters } from './parameter-values';
import { copiedEdgesOf, pinCopiedEdges, type CopiedEdge } from './copied-edges';
import { curvesFromSolved, detectProfiles, ellipsesFromSolved, regionKey, sortedUnique, type DetectedRegion, type DetectedLoop, type LoopPiece, type ProfileAnalysis, type ProfileIssue } from '../sketch/profiles';
import { textCurves } from '../sketch/text-outline';
import { resolveRef, trackShape, type ResolveOptions, type TrackedShape } from '../provenance/provenance';
import type {
  BodyOperation,
  ChamferFeature,
  Feature,
  FilletFeature,
  ExtrudeFeature,
  ExtraSketchEntity,
  Id,
  ModelDocument,
  PlaneRef,
  ProfileRef,
  RevolveFeature,
  PointSel,
  ScalarInput,
  SketchConstraint,
  SketchConstraintKind,
  SketchFeature,
  ShellFeature,
  TopoRef,
  BooleanFeature,
  ReferencePlaneFeature,
  ReferencePlaneSpec,
} from '../schema/types';
import { ORIGIN_FRAMES, offsetFrame, yDirOf } from './frames';
import { twistedRegions } from './kinds/twist';
import { evalHole } from './holes';
import { contactOf, touches } from './touches';
import { evalPattern } from './patterns';
import { axisFromRef, sketchLineAxis, trackedForRef } from './axis';
import { moveFrame, rotation, unit } from './transforms';
import { evalMirror } from './mirror';
import { evalSplit } from './kinds/split';
import { evalDeleteBody } from './kinds/delete-body';
import { evalSweep } from './kinds/sweep';
import { evalLoft } from './kinds/loft';
import { evalHelix, type HelixCurve } from './kinds/helix';
import { evalThread } from './kinds/thread';
import { evalImport } from './kinds/import';
import { evalMove } from './kinds/move';
import { evalCable, evalChannel } from './kinds/cable';
import { evalPlace } from './kinds/place';
import { evalRotate } from './kinds/rotate';
import { evalScale } from './kinds/scale';
import { evalRib } from './kinds/rib';
import { evalDraft } from './kinds/draft';
import { evalThicken } from './kinds/thicken';
import { evalStandardPart } from './kinds/standard-part';
import { evalSurface } from './kinds/surface';
import { toPlaneRange } from './kinds/extrude-to-plane';
import { bodyMissing } from './body-missing';
import { bodyFacts } from '../schema/kinds';
import { FACE_MESSAGES, resolveFaceForSketch, type FacePlaneRef } from './face-plane';
import type { BodyState, RefIssue, FeatureState, SketchOutput } from './types';
import type { BlobSource } from '../contracts/kernel';

/** What a successful feature evaluation produced. */
import type { ThreadDrawing } from './thread-drawing';
export interface FeatureOutput {
  readonly bodies: ReadonlyMap<Id, BodyState>;
  /** Only reference planes publish a frame. Sketches publish one inside `sketch`. */
  readonly frame?: PlaneFrame;
  readonly sketch?: SketchOutput;
  /** A helix publishes its curve (model coordinates), so the view can draw it and a sweep can follow it (P7-02). */
  readonly helix?: HelixCurve;
  /** A drawn thread's helix line (P7-03). Its body is unchanged. */
  readonly thread?: ThreadDrawing;
}

export interface Outcome {
  readonly state: FeatureState;
  readonly out?: FeatureOutput;
}

export interface EvalContext {
  readonly doc: ModelDocument;
  /** The stored bytes of an imported file, by SHA-256. Undefined when the store does not have it. */
  readonly blobs: BlobSource;
  readonly features: ReadonlyMap<Id, Feature>;
  readonly values: Env;
  readonly resolve: ResolveOptions;
  readonly sessionId: string;
  /** Kernel call, gated by supersession and counted by the regenerator. */
  readonly kernel: (op: KernelOp, inputs: readonly ShapeToken[]) => Promise<KernelResult>;
  /** Solver call, gated the same way. */
  readonly solve: (req: SolveRequest, options?: SolveOptions) => Promise<SolveResult>;
  /** The request the sketch feature was last committed with, if any. Used only to name the constraints that changed. */
  readonly previousSolve: (featureId: Id) => SolveRequest | undefined;
  /**
   * True for every run the regenerator makes. With no previous solve in the regenerator (a new sketch, a load, a reload, a
   * store's first run), every size of the sketch counts as changed, so its holds apply (P3-03c). A sketch solved before in the
   * same regenerator uses its previous request instead.
   */
  readonly sizesAreNew: boolean;
  /** The body as this feature sees it (the last writer before it, after rollback). */
  readonly bodyFor: (bodyId: Id) => BodyState | undefined;
  /** The output of an upstream feature, when that feature produced one. */
  readonly upstream: (featureId: Id) => FeatureOutput | undefined;
}

/** Thrown inside evaluators to end with a specific state. Converted by `evaluateFeature`. */
export class FeatureFailure extends Error {
  readonly state: FeatureState;
  constructor(state: FeatureState) {
    super(state.state === 'error' ? state.message : state.state);
    this.name = 'FeatureFailure';
    this.state = state;
  }
}

/**
 * Failures whose cause is the moment, not the sketch: a solve that ran past its limit, a solver that stopped
 * unexpectedly, or a solver that stopped at its own time limit. The same values may solve with another try, so
 * the regenerator never remembers them, and everything that depends on them is solved again next time.
 */
export const TRANSIENT_FEATURE_CODES: ReadonlySet<string> = new Set(['SKETCH_TOO_SLOW', 'SKETCH_SOLVER_FAILED', 'SKETCH_TIME_LIMIT']);

export function fail(code: string, message: string, span?: Span): FeatureFailure {
  return new FeatureFailure({ state: 'error', code, message, span });
}

function unsupported(kind: string): FeatureFailure {
  return new FeatureFailure({ state: 'unsupported', kind });
}

function whole(expr: string): Span {
  return { start: 0, end: expr.length };
}

export function scalar(input: ScalarInput, expected: Dimension, env: Env): number {
  return evaluateQuantity(input.expr, env, expected).value;
}

export function positive(input: ScalarInput, expected: Dimension, env: Env, what: string): number {
  const v = scalar(input, expected, env);
  if (!(v > 0)) throw fail('NON_POSITIVE', `${what} must be greater than zero`, whole(input.expr));
  return v;
}

export function outputOf(bodies: readonly BodyState[], extra?: Partial<FeatureOutput>): FeatureOutput {
  return { bodies: new Map(bodies.map((b) => [b.bodyId, b] as const)), ...extra };
}

/**
 * A body a step is about to change or combine. A mesh that does not close into a solid is shown and can be measured by its
 * box, nothing more: cutting or combining it would silently do nothing (measured in R6), so the step is refused in words.
 */
export function refuseUnsewn(body: BodyState, what: string): BodyState {
  if (body.sewn !== false) return body;
  throw fail(
    'UNSEWN_MESH',
    `${what} needs a closed solid, but its body is a mesh that does not close (a hole or a doubled face). It can be shown and measured by its box. Repair the mesh and import it again.`,
  );
}

// ---------- sketches ----------

const ORIGIN_PLANES = ORIGIN_FRAMES;

export function planeFrame(plane: PlaneRef, ctx: EvalContext): PlaneFrame {
  switch (plane.kind) {
    case 'origin':
      return ORIGIN_PLANES[plane.plane];
    case 'referencePlane': {
      const frame = ctx.upstream(plane.featureId)?.frame;
      if (!frame) throw fail('PLANE_UNAVAILABLE', `reference plane ${plane.featureId} is not available`);
      return frame;
    }
    case 'face':
      return faceSketchFrame(plane, ctx);
  }
}

/**
 * The frame of a sketch on a face: the body as the sketch sees it (after the features before it), the face by its
 * provenance key, and the frame rule in ./face-plane.ts. A refusal is an ordinary error on the sketch, and the features
 * that depend on the sketch are blocked, as for any failed feature.
 */
function faceSketchFrame(plane: FacePlaneRef, ctx: EvalContext): PlaneFrame {
  const body = ctx.bodyFor(plane.target);
  if (!body) throw fail('NO_TARGET_BODY', FACE_MESSAGES.lost);
  refuseUnsewn(body, 'A sketch on this face');
  const r = resolveFaceForSketch(plane.face, body.tracked, plane.xAxis);
  if (!r.ok) throw new FeatureFailure({ state: 'error', code: r.code, message: r.message });
  return r.frame;
}

/** Maps a schema constraint to the solver shape, evaluating its dimension in canonical units. */
/** The centre and radius of a circle or arc from its stored geometry, or undefined for anything else. */
function radialOf(entities: readonly SolverEntity[], id: string): { cx: number; cy: number; r: number } | undefined {
  const e = entities.find((x) => x.id === id);
  if (!e || (e.kind !== 'circle' && e.kind !== 'arc')) return undefined;
  const c = entities.find((x) => x.id === e.center);
  if (!c || c.kind !== 'point') return undefined;
  if (e.kind === 'circle') return { cx: c.x, cy: c.y, r: e.radius };
  const s = entities.find((x) => x.id === e.start);
  if (!s || s.kind !== 'point') return undefined;
  return { cx: c.x, cy: c.y, r: Math.hypot(s.x - c.x, s.y - c.y) };
}

/**
 * Whether two radial curves touch from inside, from their stored geometry: the centres are closer than the larger
 * radius. An internal tangent has centre distance |r1 - r2|, and an external one r1 + r2, so the larger radius is the
 * test. Undefined when either curve is not a circle or arc with a centre that is in the sketch.
 */
export function tangentIsInternal(entities: readonly SolverEntity[], a: string, b: string): boolean | undefined {
  const A = radialOf(entities, a);
  const B = radialOf(entities, b);
  if (!A || !B) return undefined;
  return Math.hypot(A.cx - B.cx, A.cy - B.cy) < Math.max(A.r, B.r);
}

/** A tangent constraint with its internal flag derived from the stored geometry; other constraints unchanged. */
function withDerivedInternal(k: SolverConstraintKind, entities: readonly SolverEntity[]): SolverConstraintKind {
  if (k.kind !== 'tangent') return k;
  const internal = tangentIsInternal(entities, k.a, k.b);
  return internal === undefined ? k : { ...k, internal };
}

/**
 * A size must be greater than zero. A parameter that makes it zero or negative (for example "width" set to -10 mm)
 * makes the sketch impossible, so the sketch feature fails with this reason instead of solving a different shape.
 */
function sizeOf(input: ScalarInput, expected: Dimension, env: Env, what: string): number {
  const v = scalar(input, expected, env);
  if (!(v > 0)) {
    const shown = expected.angle ? `${Number(((v * 180) / Math.PI).toFixed(3))} deg` : `${Number(v.toFixed(3))} mm`;
    // In the user's words: the kind of size, the name it reads (when it reads one), its value, and the rule.
    const named = readsNames(input.expr) ? ` "${input.expr}"` : '';
    throw new ExpressionError('NON_POSITIVE', `the ${what}${named} is ${shown}. A size must be greater than zero.`, whole(input.expr));
  }
  return v;
}

export function toSolverKind(k: SketchConstraintKind, env: Env): SolverConstraintKind {
  switch (k.kind) {
    case 'distance':
      return { kind: k.kind, a: k.a, b: k.b, value: sizeOf(k.value, LENGTH, env, 'distance') };
    case 'horizontalDistance':
    case 'verticalDistance': {
      // Horizontal and vertical dimensions are positive (ADR-008). A negative one is the same dimension with its two
      // points in the other order, so the solver receives the positive one with the points swapped. Zero is no dimension.
      const value = scalar(k.value, LENGTH, env);
      if (value === 0) throw new ExpressionError('NON_POSITIVE', 'the distance is 0 mm, and a size must be greater than zero', whole(k.value.expr));
      return value < 0 ? { kind: k.kind, a: k.b, b: k.a, value: -value } : { kind: k.kind, a: k.a, b: k.b, value };
    }
    case 'radius':
    case 'diameter':
      return { kind: k.kind, entity: k.entity, value: sizeOf(k.value, LENGTH, env, k.kind) };
    case 'distanceToLine':
      return { kind: k.kind, a: k.a, line: k.line, value: sizeOf(k.value, LENGTH, env, 'distance from the line') };
    case 'distanceBetweenLines':
      return { kind: k.kind, a: k.a, b: k.b, value: sizeOf(k.value, LENGTH, env, 'distance between the lines') };
    case 'offset':
      // Expanded into several solver relations by offsetParts, which evalSketch calls instead (ADR-013).
      throw new Error('an offset is expanded by offsetParts, not converted one-to-one');
    case 'angle':
      return { kind: 'angle', a: k.a, b: k.b, value: sizeOf(k.value, ANGLE, env, 'angle') };
    default:
      return k;
  }
}

/**
 * Constraint ids whose definition differs from the previous request, or that are new. Only ranks the suspects of a failed
 * solve; it never changes a solved result.
 */
export function changedConstraintIds(previous: SolveRequest, current: SolveRequest): Id[] {
  const before = new Map(previous.constraints.map((c) => [c.id, canonicalJson(c.constraint)] as const));
  return current.constraints.filter((c) => before.get(c.id) !== canonicalJson(c.constraint)).map((c) => c.id);
}

/**
 * The sentence for a sketch the solver could not solve. Constraints are named by `describe` (what they are), and entities
 * by `entityOf`. Suspects appear in one list, and a guess is never called a proof (ADR-009).
 */
export function notSolvedMessage(
  res: SolveResult,
  describe: (id: string) => string = () => 'a constraint',
  entityOf: (id: string) => SolverEntity | undefined = () => undefined,
): string {
  return unsolvedSentence(res, describe, entityOf);
}

/** The ids of a sketch's enabled size constraints (the ones a size can move a part through). */
function sizeConstraintIds(f: SketchFeature): Id[] {
  const SIZE = new Set(['distance', 'horizontalDistance', 'verticalDistance', 'distanceToLine', 'distanceBetweenLines', 'radius', 'diameter', 'angle']);
  return f.constraints.filter((c) => c.enabled && SIZE.has(c.constraint.kind)).map((c) => c.id);
}

/** Entity ids a constraint refers to, as the sketch reads them (P3-03b). Mirrors the sketch's own reference rule. */
function constraintEntityRefs(k: SketchConstraintKind): Id[] {
  const sel = (s?: PointSel): Id[] => (s ? [s.entity] : []);
  const idOf = (v: Id | PointSel): Id[] => (typeof v === 'string' ? [v] : [v.entity]);
  switch (k.kind) {
    case 'coincident':
      return [...sel(k.a), ...sel(k.b)];
    case 'horizontal':
    case 'vertical':
      return [k.line];
    case 'parallel':
    case 'perpendicular':
    case 'tangent':
    case 'equal':
    case 'concentric':
    case 'collinear':
      return [k.a, k.b];
    case 'midpoint':
      return [...sel(k.point), k.line];
    case 'symmetric':
      return [...sel(k.a), ...sel(k.b), ...idOf(k.about)];
    case 'fixed':
      return sel(k.point);
    case 'distance':
    case 'horizontalDistance':
    case 'verticalDistance':
      return [...sel(k.a), ...sel(k.b)];
    case 'angle':
      return [k.a, k.b];
    case 'radius':
    case 'diameter':
      return [k.entity];
    case 'distanceToLine':
      return [...sel(k.a), k.line];
    case 'distanceBetweenLines':
      return [k.a, k.b];
    case 'pointOnCurve':
      return [...sel(k.point), k.curve];
    case 'offset':
      return k.pairs.flatMap((p) => [p.original, p.copy]);
  }
  return [];
}

/** The point entities of an entity, as the sketch stores them. */
function pointsOfEntity(e: SketchFeature['entities'][number]): Id[] {
  switch (e.kind) {
    case 'point':
      return [e.id];
    case 'line':
      return [e.start, e.end];
    case 'circle':
      return [e.center];
    case 'arc':
      return [e.center, e.start, e.end];
    case 'spline':
      return [...e.controlPoints];
  }
}

/**
 * The entities connected to `start` through the sketch's constraints, not counting the constraints in `skip` (P3-03b).
 * Two entities are connected when a constraint names both, or when one is a line, arc or circle and the other is one of
 * its points. Returns the connected entities and the points among them.
 */
function connectedPart(f: SketchFeature, start: Id, skip: ReadonlySet<Id>): { entities: Set<Id>; points: Id[] } {
  const byId = new Map(f.entities.map((e) => [e.id, e] as const));
  const adj = new Map<Id, Id[]>();
  const link = (a: Id, b: Id): void => {
    if (a === b) return;
    adj.set(a, [...(adj.get(a) ?? []), b]);
    adj.set(b, [...(adj.get(b) ?? []), a]);
  };
  for (const e of f.entities) for (const p of pointsOfEntity(e)) link(e.id, p);
  for (const c of f.constraints) {
    if (!c.enabled || skip.has(c.id)) continue;
    const refs = constraintEntityRefs(c.constraint);
    for (const r of refs.slice(1)) link(refs[0]!, r);
  }
  const seen = new Set<Id>([start]);
  const queue: Id[] = [start];
  while (queue.length > 0) {
    const id = queue.shift()!;
    for (const n of adj.get(id) ?? []) {
      if (seen.has(n)) continue;
      seen.add(n);
      queue.push(n);
    }
  }
  const points = new Set<Id>();
  for (const id of seen) {
    const e = byId.get(id);
    if (e?.kind === 'point') points.add(id);
    else if (e) for (const p of pointsOfEntity(e)) points.add(p);
  }
  return { entities: seen, points: [...points].filter((p) => byId.get(p)?.kind === 'point') };
}

/** A solver request for the plan of a changed size: its helpers are named `hold:` or `rigid:`, and are not in the answer. */
interface HoldPlan {
  readonly request: SolveRequest;
}

/**
 * The most solves a changed size may add before the plain solve decides (P3-03b). One extra solve at most, so a regeneration
 * with changed sizes costs at most about twice the plain solve. The plan is one request for all changed sizes together.
 */
export const MAX_PLAN_SOLVES = 1;

/** The rigid groups a plan may hold together: a plate with more points than this is not made rigid (its pairs grow fast). */
const MAX_RIGID_GROUP = 12;

/**
 * The corner rule (P3-03c). A changed radius of an arc moves that arc and every arc equal to it, with their points. A changed
 * chamfer leg moves the cut end it is measured from. Those points are the only ones that move; every other point is held, so
 * the outer sides of a rounded or chamfered plate stay where they are, and no relation is added to the sketch. Returns the
 * changed constraints the rule covers and the points that move, or null when no changed size is a corner size.
 */
function cornerRule(f: SketchFeature, changedSet: ReadonlySet<Id>, fixedPoints: ReadonlySet<Id>): { covered: Set<Id>; moving: Set<Id> } | null {
  const covered = new Set<Id>();
  const moving = new Set<Id>();
  const arcs = new Map<Id, Extract<SketchFeature['entities'][number], { kind: 'arc' }>>();
  const lines = new Map<Id, Extract<SketchFeature['entities'][number], { kind: 'line' }>>();
  for (const e of f.entities) {
    if (e.kind === 'arc') arcs.set(e.id, e);
    else if (e.kind === 'line') lines.set(e.id, e);
  }
  for (const c of f.constraints) {
    if (!c.enabled || !changedSet.has(c.id)) continue;
    const k = c.constraint;
    if (k.kind === 'radius' && arcs.has(k.entity)) {
      covered.add(c.id);
      // The arcs equal to this one (a corner's partner in one edit) change with it.
      const group = new Set<Id>([k.entity]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const d of f.constraints) {
          if (!d.enabled || d.constraint.kind !== 'equal') continue;
          const { a, b } = d.constraint;
          if (group.has(a) === group.has(b) || !arcs.has(a) || !arcs.has(b)) continue;
          group.add(a);
          group.add(b);
          grew = true;
        }
      }
      for (const id of group) {
        const arc = arcs.get(id)!;
        for (const p of [arc.center, arc.start, arc.end]) moving.add(p);
      }
    } else if (k.kind === 'distanceToLine' && (k.a.point === 'start' || k.a.point === 'end') && lines.has(k.a.entity)) {
      const line = lines.get(k.a.entity)!;
      const end = k.a.point === 'start' ? line.start : line.end;
      if (fixedPoints.has(end)) continue;
      covered.add(c.id);
      moving.add(end);
    }
  }
  return covered.size > 0 ? { covered, moving } : null;
}

/**
 * The one plan for a sketch whose sizes changed (P3-03b). Each changed point-to-line size holds the reference line's connected
 * part where it is, so the point moves and the plate does not. For two parallel lines (distance between lines), the first
 * line is held at its ends, so the second moves. If a changed size's point is fixed, the point cannot move, so the reference
 * part is kept rigid instead and may slide as one, with its translation along y pinned to the point. With no changed size
 * there is no plan, and the solve is the plain one.
 */
function holdPlan(f: SketchFeature, entities: SolverEntity[], constraints: SolverConstraint[], changed: readonly Id[]): HoldPlan | null {
  // An offset's solver relations are named `id#n`: a change to any of them is a change to the offset `id`.
  const changedSet = new Set(changed.map((id) => id.split('#')[0]!));
  const fixedPoints = new Set<Id>();
  for (const c of f.constraints) if (c.enabled && c.constraint.kind === 'fixed') fixedPoints.add(c.constraint.point.entity);
  const at = new Map(entities.filter((e): e is Extract<SolverEntity, { kind: 'point' }> => e.kind === 'point').map((e) => [e.id, e] as const));
  const held = new Set<Id>();
  const heldEntities = new Set<Id>();
  const heldRadii = new Map<Id, number>();
  const rigid: { group: Id[]; mover: Id }[] = [];
  const circles = new Map<Id, Extract<SketchFeature['entities'][number], { kind: 'circle' }>>();
  for (const e of f.entities) if (e.kind === 'circle') circles.set(e.id, e);
  let pinned = false;
  const corner = cornerRule(f, changedSet, fixedPoints);
  for (const c of f.constraints) {
    if (!c.enabled || !changedSet.has(c.id) || corner?.covered.has(c.id)) continue;
    const k = c.constraint;
    if (k.kind === 'distanceToLine') {
      const part = connectedPart(f, k.line, changedSet);
      for (const p of part.points) held.add(p);
      for (const e of part.entities) heldEntities.add(e);
      if (fixedPoints.has(k.a.entity)) pinned = true;
      rigid.push({ group: part.points, mover: k.a.entity });
    } else if (k.kind === 'offset') {
      // ADR-013 under P3-03b: the originals hold where they are, and the copies move to the new distance.
      for (const pair of k.pairs) {
        const original = f.entities.find((e) => e.id === pair.original);
        if (!original) continue;
        heldEntities.add(original.id);
        for (const pid of pointsOfEntity(original)) {
          held.add(pid);
          heldEntities.add(pid);
        }
        // A circle's radius is not a point: it is held at its stored (solved) value, as the point positions are.
        if (original.kind === 'circle') heldRadii.set(original.id, original.radius);
      }
    } else if (k.kind === 'distance' && !fixedPoints.has(k.a.entity) && !fixedPoints.has(k.b.entity)) {
      // P3-04h: a size between two points, neither placed, keeps the side it starts from (the master line of a pattern starts
      // at the original, so a spacing change moves the copies and not the original). Soft: the plain solve decides if it fails.
      held.add(k.a.entity);
      heldEntities.add(k.a.entity);
    } else if ((k.kind === 'diameter' || k.kind === 'radius') && circles.has(k.entity) && !fixedPoints.has(circles.get(k.entity)!.center)) {
      // P3-04h: a circle's size keeps its centre where it is (the ring's centre stays, the diameter changes).
      const centre = circles.get(k.entity)!.center;
      held.add(centre);
      heldEntities.add(centre);
    } else if (k.kind === 'distanceBetweenLines') {
      const line = f.entities.find((e) => e.id === k.a);
      if (line?.kind === 'line') {
        for (const p of [line.start, line.end]) held.add(p);
        heldEntities.add(line.id);
        heldEntities.add(line.start);
        heldEntities.add(line.end);
      }
    }
  }
  if (corner) {
    for (const e of f.entities) {
      for (const p of pointsOfEntity(e)) if (!corner.moving.has(p)) held.add(p);
    }
    for (const e of f.entities) {
      if (pointsOfEntity(e).every((p) => held.has(p))) heldEntities.add(e.id);
    }
  }
  if (pinned) {
    const pairs: SolverConstraint[] = [];
    for (const { group, mover } of rigid) {
      if (group.length < 2 || group.length > MAX_RIGID_GROUP) continue;
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length; j++) {
          const a = at.get(group[i]!);
          const b = at.get(group[j]!);
          if (!a || !b) continue;
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (d < 1e-9) continue;
          pairs.push({ id: `rigid:${group[i]}:${group[j]}`, constraint: { kind: 'distance', a: { entity: group[i]!, point: 'self' }, b: { entity: group[j]!, point: 'self' }, value: d } });
        }
      }
      // The group's translation along y is pinned to the fixed point, so the plate cannot slide up or down.
      const g0 = at.get(group[0]!);
      const m = at.get(mover);
      if (g0 && m && !group.includes(mover)) {
        pairs.push({ id: `rigid:y:${group[0]}:${mover}`, constraint: { kind: 'verticalDistance', a: { entity: group[0]!, point: 'self' }, b: { entity: mover, point: 'self' }, value: m.y - g0.y } });
      }
    }
    if (pairs.length === 0) return null;
    return { request: { entities, constraints: [...constraints, ...pairs] } };
  }
  if (held.size === 0 && heldRadii.size === 0) return null;
  // The held part is where it is, so its own unchanged constraints are already met by it. Leaving them out keeps them from
  // being reported as redundant against the holds. Changed constraints stay, so a size that moves inside the part is not
  // frozen: the plan then fails and the plain solve decides.
  const inside = new Set(
    f.constraints
      .filter((c) => c.enabled && !changedSet.has(c.id) && constraintEntityRefs(c.constraint).every((r) => heldEntities.has(r)))
      .map((c) => c.id),
  );
  const kept = constraints.filter((c) => !inside.has(c.id));
  const holds: SolverConstraint[] = [
    ...[...held].map((p): SolverConstraint => ({ id: `hold:${p}`, constraint: { kind: 'fixed', point: { entity: p, point: 'self' } } })),
    ...[...heldRadii].map(([e, r]): SolverConstraint => ({ id: `hold:r:${e}`, constraint: { kind: 'radius', entity: e, value: r } })),
  ];
  return { request: { entities, constraints: [...kept, ...holds] } };
}

/** The sketch's entities at the positions a solve found: the start of a plain solve that is already a solution. */
function seededAt(request: SolveRequest, at: SolveResult): SolveRequest {
  const entities = request.entities.map((e): SolverEntity => {
    if (e.kind === 'point') {
      const p = at.points[e.id];
      return p ? { ...e, x: p.x, y: p.y } : e;
    }
    if (e.kind === 'circle' && at.radii[e.id] !== undefined) return { ...e, radius: at.radii[e.id]! };
    return e;
  });
  return { ...request, entities };
}

/**
 * The solve of a sketch. A plan (at most MAX_PLAN_SOLVES of them) is accepted when it has no conflict and no failure. Its own
 * helper constraints (`hold:` and `rigid:`) are removed from the answer, and redundancy among them is not reported. Otherwise
 * the plain solve decides.
 */
async function solveWithPlan(
  request: SolveRequest,
  plan: HoldPlan | null,
  solve: (req: SolveRequest) => Promise<SolveResult>,
): Promise<SolveResult> {
  if (plan) {
    const r = await solve(plan.request);
    if ((r.status === 'solved' || r.status === 'redundant') && r.conflicting.length === 0) {
      // The plan's positions are the answer. Its dof, defined state and redundancy are not: they describe the system with
      // the helpers in it, so a plate with a hold reads as fixed. The sketch's own answer is a plain solve of the sketch
      // without helpers, started at the plan's positions (already a solution of it, so it converges at once).
      const own = await solve(seededAt(request, r));
      if (own.status === 'solved' || own.status === 'redundant') {
        return { ...own, points: r.points, radii: r.radii };
      }
    }
  }
  return solve(request);
}

/** The points an entity refers to, as the solver sees them. */
function pointRefsOf(e: SolverEntity): string[] {
  switch (e.kind) {
    case 'line':
      return [e.start, e.end];
    case 'arc':
      return [e.center, e.start, e.end];
    case 'circle':
      return [e.center];
    case 'spline':
      return [...e.controlPoints];
    default:
      return [];
  }
}

/**
 * ADR-013: the solver's relations for one offset, derived from its id (`id#n`), and the helper entities they need. A pair of
 * lines is distanceBetweenLines (which makes them parallel), and a copy end that is not joined to anything else is also tied
 * at the same distance from the original's end, so the copy's end is square to the original.
 *
 * A pair of circles or arcs is concentric, and its radius follows from the original's by an exact relation inside the solve,
 * not from a stored number: a helper line from the shared centre, held horizontal; a helper point A on the original on that
 * line, and a helper point B on the copy on that line, with the distance between A and B equal to the offset. Along one ray
 * the radii differ by exactly that distance, so the copy's radius is the original's radius less side times the distance, and
 * it follows when the original changes. The helpers add as many relations as unknowns (no degree of freedom), and their ids
 * start with the offset's id, so the sketch never reports them. A free arc end is tied at the distance to the original's
 * end. A pair whose ends are not in the sketch is skipped.
 */
export function offsetParts(
  id: Id,
  k: Extract<SketchConstraintKind, { kind: 'offset' }>,
  entities: readonly SolverEntity[],
  constraints: readonly SketchConstraint[],
  env: Env,
): { entities: SolverEntity[]; constraints: SolverConstraint[] } {
  const value = sizeOf(k.value, LENGTH, env, 'offset distance');
  const byId = new Map(entities.map((e) => [e.id, e] as const));
  const refs = new Map<string, number>();
  for (const e of entities) for (const r of pointRefsOf(e)) refs.set(r, (refs.get(r) ?? 0) + 1);
  // A point joined by a coincident relation is not free, even when the copy is the only thing that refers to it.
  const joined = new Set<string>();
  for (const c of constraints) {
    if (c.enabled && c.constraint.kind === 'coincident') {
      joined.add(c.constraint.a.entity);
      joined.add(c.constraint.b.entity);
    }
  }
  const at = (pid: string): { x: number; y: number } | undefined => {
    const e = byId.get(pid);
    return e && e.kind === 'point' ? { x: e.x, y: e.y } : undefined;
  };
  const out: SolverConstraint[] = [];
  const helpers: SolverEntity[] = [];
  const push = (constraint: SolverConstraintKind): void => {
    out.push({ id: `${id}#${out.length}`, constraint });
  };
  // Each pair in the sketch's own order, so the derived ids are stable.
  for (const [pairIndex, p] of k.pairs.entries()) {
    const o = byId.get(p.original);
    const c = byId.get(p.copy);
    if (!o || !c) continue;
    if (o.kind === 'line' && c.kind === 'line') {
      push({ kind: 'distanceBetweenLines', a: o.id, b: c.id, value });
      const ends: [string, string][] = [
        [o.start, c.start],
        [o.end, c.end],
      ];
      for (const [oe, ce] of ends) {
        const free = (refs.get(ce) ?? 0) <= 1 && !joined.has(ce);
        if (free) push({ kind: 'distance', a: { entity: oe, point: 'self' }, b: { entity: ce, point: 'self' }, value });
      }
    } else if ((o.kind === 'arc' || o.kind === 'circle') && c.kind === o.kind) {
      push({ kind: 'concentric', a: o.id, b: c.id });
      const centre = at(o.center);
      if (!centre) continue;
      const radiusOf = (e: SolverEntity): number | undefined => {
        if (e.kind === 'circle') return e.radius;
        if (e.kind !== 'arc') return undefined;
        const s = at(e.start);
        return s ? Math.hypot(s.x - centre.x, s.y - centre.y) : undefined;
      };
      const r0 = radiusOf(o);
      const r1 = radiusOf(c);
      if (r0 === undefined || r1 === undefined) continue;
      // The helpers, named by the offset and the pair: the line L from the centre, held horizontal; A on the original and B
      // on the copy, both on L; the signed x-distance AB is the offset. The copy's radius then differs from the original's by value.
      const hk = `${id}#${pairIndex}`;
      const L = `${hk}:L`;
      const A = `${hk}:A`;
      const B = `${hk}:B`;
      helpers.push({ id: A, kind: 'point', x: centre.x + r0, y: centre.y });
      helpers.push({ id: B, kind: 'point', x: centre.x + r1, y: centre.y });
      helpers.push({ id: L, kind: 'line', start: o.center, end: A });
      push({ kind: 'horizontal', line: L });
      push({ kind: 'pointOnCurve', point: { entity: A, point: 'self' }, curve: o.id });
      push({ kind: 'pointOnCurve', point: { entity: B, point: 'self' }, curve: c.id });
      push({ kind: 'pointOnCurve', point: { entity: B, point: 'self' }, curve: L });
      // Signed along L, so the copy is on the side of its side: outside for side -1 (the copy's radius is r0 + value), inside for
      // side +1 (r0 - value). An unsigned distance has a second root on the other side of the original, which the solver can take.
      push({ kind: 'horizontalDistance', a: { entity: A, point: 'self' }, b: { entity: B, point: 'self' }, value: -p.side * value });
      if (o.kind === 'arc' && c.kind === 'arc') {
        const ends: [string, string][] = [
          [o.start, c.start],
          [o.end, c.end],
        ];
        for (const [oe, ce] of ends) {
          const free = (refs.get(ce) ?? 0) <= 1 && !joined.has(ce);
          if (!free) continue;
          // The copy's end lies on the ray from the centre through the original's end. An arc's end is already on its circle,
          // so the ray alone fixes its angle, and its radius is the copy's (no second relation that would be redundant).
          const ray = `${hk}:${oe}`;
          helpers.push({ id: ray, kind: 'line', start: o.center, end: oe });
          push({ kind: 'pointOnCurve', point: { entity: ce, point: 'self' }, curve: ray });
        }
      }
    }
  }
  return { entities: helpers, constraints: out };
}

/**
 * The solver's request for a sketch: its entities and enabled constraints, with the helper entities and constraints of its
 * offsets (ADR-013) and every size read from `values`. The helper entities are solver-only: they are not the sketch's
 * curves, so profiles ignore them. The regenerator and a drag both build the request here, so a drag solves what the
 * document solves.
 */
export function solveRequestOf(
  name: string,
  sketchEntities: SketchFeature['entities'],
  sketchConstraints: SketchFeature['constraints'],
  values: Env,
  extra: readonly ExtraSketchEntity[] = [],
  copied: ReadonlyMap<Id, CopiedEdge> = new Map(),
): { request: SolveRequest; helperIds: Set<Id> } {
  // P8-07: a copied edge's end points are pinned to their projection, and the copied line joins the request (copied-edges.ts).
  const pin = pinCopiedEdges(name, placeFixedPoints(name, sketchEntities, sketchConstraints, values), extra, copied);
  const entities: SolverEntity[] = [...pin.points, ...ellipsesOf(extra), ...pin.lines];
  const helperIds = new Set<Id>();
  const constraints: SolverConstraint[] = [...pin.constraints];
  for (const c of sketchConstraints) {
    if (!c.enabled) continue;
    try {
      if (c.constraint.kind === 'offset') {
        const parts = offsetParts(c.id, c.constraint, entities, sketchConstraints, values);
        entities.push(...parts.entities);
        for (const h of parts.entities) helperIds.add(h.id);
        constraints.push(...parts.constraints);
        continue;
      }
      constraints.push({ id: c.id, constraint: withDerivedInternal(toSolverKind(c.constraint, values), entities) });
    } catch (err) {
      if (err instanceof ExpressionError) {
        // Named by the sketch, not by the constraint's internal id: the user sees the sketch's name and the size's words.
        throw new FeatureFailure({ state: 'error', code: err.code, message: `${name}: ${err.message}`, span: err.span, constraintIds: [c.id] });
      }
      throw err;
    }
  }
  return { request: { entities, constraints }, helperIds };
}

/**
 * The solver's form of a sketch's ellipses (P8-07). Other extra kinds are refused by evalSketch before any solve, so they
 * never reach this.
 */
function ellipsesOf(extra: readonly ExtraSketchEntity[]): SolverEntity[] {
  const out: SolverEntity[] = [];
  for (const e of extra) {
    if (e.kind !== 'ellipse') continue;
    out.push({ id: e.id, kind: 'ellipse', center: e.center, majorRadius: e.majorRadius, minorRadius: e.minorRadius, rotation: e.rotation, ...(e.construction ? { construction: true } : {}) });
  }
  return out;
}

/** ADR-019: a point fixed at a stated place starts there, and the solver holds a fixed point where it starts. */
function placeFixedPoints(name: string, entities: SketchFeature['entities'], constraints: SketchFeature['constraints'], values: Env): SketchFeature['entities'] {
  const places = new Map<Id, { x: number; y: number }>();
  for (const c of constraints) {
    const k = c.constraint;
    if (!c.enabled || k.kind !== 'fixed' || !k.at || k.point.point !== 'self') continue;
    try {
      places.set(k.point.entity, { x: scalar(k.at.x, LENGTH, values), y: scalar(k.at.y, LENGTH, values) });
    } catch (err) {
      if (err instanceof ExpressionError) throw new FeatureFailure({ state: 'error', code: err.code, message: `${name}: the place of point ${k.point.entity}: ${err.message}`, constraintIds: [c.id] });
      throw err;
    }
  }
  return places.size === 0 ? entities : entities.map((e) => (e.kind === 'point' && places.has(e.id) ? { ...e, ...places.get(e.id)! } : e));
}

/** The request a drag of a sketch solves, built as the regenerator builds it, with the sizes of the document's parameters. */
export function sketchSolveRequest(
  doc: ModelDocument,
  sketch: { name: string; entities: SketchFeature['entities']; constraints: SketchFeature['constraints']; extraEntities?: SketchFeature['extraEntities'] },
): SolveRequest {
  const graph = buildGraph(doc);
  const cycles = findCycles(graph);
  const cyclic = new Set(cycles.flat());
  const cycleOf = new Map<string, string[]>();
  for (const c of cycles) for (const n of c) cycleOf.set(n, c);
  const pv = evaluateParameters(doc, graph, cyclic, cycleOf);
  return solveRequestOf(sketch.name, sketch.entities, sketch.constraints, pv.env, sketch.extraEntities ?? []).request;
}

export async function evalSketch(f: SketchFeature, ctx: EvalContext): Promise<Outcome> {
  // P8-00 entities that are not built yet (text, copied edges) fail the sketch in plain words, and the features after it are
  // blocked. Ellipses are built (P8-07).
  const extra = f.extraEntities ?? [];
  const frame = planeFrame(f.plane, ctx);
  // P8-07: each copied edge is read from its body now, before the solve (a missing or curved edge fails the sketch here).
  const copied = copiedEdgesOf(f.name, frame, extra, ctx);
  const { request, helperIds } = solveRequestOf(f.name, f.entities, f.constraints, ctx.values, extra, copied);
  const entities: SolverEntity[] = [...request.entities];
  const constraints: SolverConstraint[] = [...request.constraints];
  // Plain names for the messages: what each constraint and entity is, from the request the solver sees.
  const described = new Map(constraints.map((c) => [c.id, describeConstraint(c.constraint)]));
  const describe = (id: string): string => described.get(id) ?? 'a constraint';
  const entityById = new Map(entities.map((e) => [e.id, e]));
  const entityOf = (id: string): SolverEntity | undefined => entityById.get(id);
  const previous = ctx.previousSolve(f.id);
  const changed = previous ? changedConstraintIds(previous, request) : ctx.sizesAreNew ? sizeConstraintIds(f) : [];
  let res: SolveResult;
  try {
    const plan = changed.length > 0 ? holdPlan(f, entities, constraints, changed) : null;
    res = await solveWithPlan(request, plan, (req) => ctx.solve(req, changed.length > 0 ? { changed } : undefined));
  } catch (err) {
    // A solver that cannot handle this sketch says so, and the feature is unsupported, not failed.
    if (isSketchUnsupported(err)) throw unsupported(`sketch: ${err.reason}`);
    // Too slow or stopped: the sketch is unchanged and nothing was proved, so the feature fails with a plain message.
    if (isSketchSolverFailure(err)) {
      const tooSlow = err.reason === 'TIMED_OUT';
      throw new FeatureFailure({
        state: 'error',
        code: tooSlow ? 'SKETCH_TOO_SLOW' : 'SKETCH_SOLVER_FAILED',
        message: tooSlow ? TOO_SLOW_SENTENCE : SOLVER_STOPPED_SENTENCE,
        detail: err.message,
      });
    }
    throw err;
  }
  if (res.status === 'conflicting') {
    const proof = res.diagnostics.find((d) => d.code === 'CONFLICT');
    throw new FeatureFailure({
      state: 'error',
      code: 'SKETCH_CONFLICT',
      message: conflictSentence(res.conflicting.map(describe)),
      detail: proof?.message,
      constraintIds: res.conflicting,
    });
  }
  if (res.status === 'failed') {
    const limit = res.diagnostics.find((d) => d.code === 'TIME_LIMIT');
    if (limit) throw new FeatureFailure({ state: 'error', code: 'SKETCH_TIME_LIMIT', message: TIME_LIMIT_SENTENCE, detail: limit.message });
    throw new FeatureFailure({
      state: 'error',
      code: 'SKETCH_NOT_SOLVED',
      message: unsolvedSentence(res, describe, entityOf),
      detail: technicalDetail(res),
    });
  }

  let analysis: ProfileAnalysis;
  try {
    analysis = detectProfiles(
      [...curvesFromSolved(entities.filter((e) => !helperIds.has(e.id)), res.points, res.radii), ...extra.filter((e): e is Extract<ExtraSketchEntity, { kind: 'text' }> => e.kind === 'text').flatMap((e) => {
        const anchor = res.points[e.anchor];
        if (!anchor) throw new Error(`Text "${e.value}" refers to missing anchor ${e.anchor}.`);
        return textCurves(e, anchor);
      })],
      ellipsesFromSolved(entities, res.points, res.ellipses),
    );
  } catch (err) {
    throw fail('SKETCH_INCOMPLETE', (err as Error).message);
  }
  const sketch: SketchOutput = {
    frame,
    request,
    status: res.status,
    dof: res.dof,
    redundant: res.redundant,
    diagnostics: res.diagnostics,
    mobility: res.mobility,
    points: res.points,
    radii: res.radii,
    ellipses: res.ellipses,
    regions: analysis.regions,
    issues: analysis.issues,
  };
  return { state: { state: 'ok' }, out: { bodies: new Map(), sketch } };
}

// ---------- profile selection ----------

function labelOf(piece: LoopPiece): string {
  return piece.count > 1 ? `lat:${piece.entity}.${piece.index}` : `lat:${piece.entity}`;
}

function toCurve(piece: LoopPiece): ProfileCurve {
  const label = labelOf(piece);
  const c = piece.curve;
  switch (c.kind) {
    case 'line':
      return { kind: 'line', label, start: c.start, end: c.end };
    case 'arc':
      return { kind: 'arc', label, center: c.center, radius: c.radius, startAngle: c.startAngle, sweep: c.sweep };
    case 'circle':
      return { kind: 'circle', label, center: c.center, radius: c.radius };
    case 'spline':
      return { kind: 'spline', label, points: c.points };
    case 'ellipse':
      return { kind: 'ellipse', label, center: c.center, majorRadius: c.majorRadius, minorRadius: c.minorRadius, rotation: c.rotation };
  }
}

function loopCurves(loop: DetectedLoop): ProfileCurve[] {
  return loop.pieces.map(toCurve);
}

function toProfileRegion(r: DetectedRegion): ProfileRegion {
  return { outer: loopCurves(r.outer), holes: r.holes.map(loopCurves) };
}

export interface SelectedProfile {
  readonly sketchId: Id;
  readonly frame: PlaneFrame;
  readonly regions: readonly ProfileRegion[];
  readonly sketch: SketchOutput;
}

/**
 * Matches each selection to a region of its sketch by the set of entity ids that bound it.
 * Never guesses: a missing region is 'lost', and a region that cannot be named uniquely is
 * 'ambiguous'. An open or self-intersecting loop that touches the selection is reported with
 * its own code.
 */
export function selectProfiles(profiles: readonly ProfileRef[], ctx: EvalContext): SelectedProfile {
  if (profiles.length === 0) throw fail('NO_PROFILE', 'no profile is selected');
  const sketchId = profiles[0]!.sketchId;
  if (profiles.some((p) => p.sketchId !== sketchId)) throw fail('PROFILE_MISMATCH', 'all profiles must come from one sketch');
  const sketch = ctx.upstream(sketchId)?.sketch;
  if (!sketch) throw fail('PROFILE_UNAVAILABLE', `sketch ${sketchId} is not available`);

  const regions: ProfileRegion[] = [];
  const issues: RefIssue[] = [];
  for (const p of profiles) {
    if (p.outer.length === 0) throw fail('NO_PROFILE', 'a profile has no outer loop selected');
    const key = regionKey(p.outer, p.holes);
    const selected = new Set(sortedUnique([...p.outer, ...p.holes.flat()]));
    const matches = sketch.regions.map((r, index) => ({ r, index })).filter(({ r }) => r.key === key);
    if (matches.length === 0) {
      const broken: ProfileIssue | undefined = sketch.issues.find((i) => i.entities.some((e) => selected.has(e)));
      if (broken) throw fail(broken.code, broken.message);
      issues.push({ ref: key, state: 'lost' });
      continue;
    }
    if (matches.length > 1 || matches[0]!.r.ambiguous) {
      issues.push({ ref: key, state: 'ambiguous', candidates: matches.map((m) => m.index) });
      continue;
    }
    regions.push(toProfileRegion(matches[0]!.r));
  }
  if (issues.length > 0) throw new FeatureFailure({ state: 'referenceIssue', issues });
  return { sketchId, frame: sketch.frame, regions, sketch };
}

// ---------- creation: extrude and revolve ----------

/** A solid during a feature: its token, its provenance, and its bounds. */
export interface Solid {
  readonly token: ShapeToken;
  readonly tracked: TrackedShape;
  readonly bounds: Bounds;
  /** Solids in the result and its volume (mm^3), when the kernel reported them. */
  readonly solids?: number;
  readonly volume?: number;
}

export function solidOf(featureId: Id, r: KernelResult, inputs: readonly TrackedShape[]): Solid {
  return { token: r.shape, tracked: trackShape(featureId, r, inputs), bounds: r.bounds, solids: r.solids, volume: r.volume };
}

/** Where a box is, for a message. */
function boxText(b: Bounds): string {
  const n = (v: number): string => String(Math.round(v * 100) / 100 + 0);
  return (['x', 'y', 'z'] as const).map((a, i) => `${a} ${n(b.min[i]!)} to ${n(b.max[i]!)}`).join(', ');
}

/** One binary boolean step. Provenance is carried from both inputs into the result. */
export async function booleanStep(ctx: EvalContext, featureId: Id, kind: BooleanKind, a: Solid, b: Solid): Promise<Solid> {
  const r = await ctx.kernel({ op: 'boolean', kind }, [a.token, b.token]);
  return solidOf(featureId, r, [a.tracked, b.tracked]);
}

const EMPTY_MESSAGE: Record<BooleanKind, string> = {
  fuse: 'The join left nothing.',
  cut: 'Subtracting the tool body leaves nothing: the body would be empty. Nothing changed.',
  intersect: 'The bodies share no volume, so the intersection is empty. Nothing changed.',
};

/** A cut that changes the main body's volume by less than this (relative) changed nothing: the tool did not touch it. */
const CUT_NO_CHANGE = 1e-6;

/**
 * Whether the kernel result of a combine shows contact between the tool and the body. The kernel's solid count decides a
 * join: the result has fewer solids than the two inputs together only when they share a face or some volume (a tool inside
 * the body gives one solid). The volume decides a subtract: no change means the tool never touched the body. Results
 * without a solid count or volume (the fake kernel) use the history.
 */
function sharesMaterial(kind: BooleanKind, a: Solid, b: Solid, r: KernelResult): boolean {
  if (kind === 'fuse' && r.solids !== undefined && a.solids !== undefined && b.solids !== undefined) {
    return r.solids < a.solids + b.solids;
  }
  if (kind === 'cut' && r.volume !== undefined && a.volume !== undefined) {
    return Math.abs(r.volume - a.volume) > CUT_NO_CHANGE * Math.abs(a.volume);
  }
  if (kind === 'intersect') return true;
  return touches(r.history);
}

/**
 * One combine step, judged from the solids. A tool that is apart from the body (their boxes leave a gap) is refused at once.
 * Otherwise the kernel runs, and a result that shows no shared material is refused too, naming the tool. A result with no
 * faces (a subtract that leaves nothing, or an intersect of bodies that share no volume) is refused in its own words.
 */
async function combineStep(ctx: EvalContext, featureId: Id, kind: BooleanKind, a: Solid, b: Solid, tool: Id): Promise<Solid> {
  const name = ctx.doc.features.find((f) => f.id === tool)?.name ?? tool;
  const apart = contactOf(a.bounds, b.bounds) === 'apart';
  if (apart) throw noContact(a, b, name);
  let r: KernelResult;
  try {
    r = await ctx.kernel({ op: 'boolean', kind }, [a.token, b.token]);
  } catch (err) {
    if (isKernelFailure(err) && /left no faces/.test(err.message)) throw fail('BOOLEAN_EMPTY', EMPTY_MESSAGE[kind]);
    throw err;
  }
  if (!sharesMaterial(kind, a, b, r)) throw noContact(a, b, name);
  return solidOf(featureId, r, [a.tracked, b.tracked]);
}

/** The refusal for a tool that shares no material with the body: an edge or point meeting is said as such. */
function noContact(a: Solid, b: Solid, name: string): unknown {
  if (contactOf(a.bounds, b.bounds) === 'edge') {
    return fail('BOOLEAN_EDGE_CONTACT', `The tool body '${name}' touches the body only along an edge or at a point, so there is nothing to combine. Nothing changed.`);
  }
  return fail('BOOLEAN_NO_CONTACT', `The tool body '${name}' does not touch the body, so there is nothing to combine. Nothing changed.`);
}

/**
 * Sweeps every region of the profile in its own kernel operation, then joins the sweeps one by
 * one. A kernel step makes one region at a time (ADR-006).
 */
export async function sweepRegions(
  featureId: Id,
  regions: readonly ProfileRegion[],
  ctx: EvalContext,
  step: (region: ProfileRegion) => KernelOp,
): Promise<Solid> {
  let solids: Solid[] = [];
  for (const region of regions) solids.push(solidOf(featureId, await ctx.kernel(step(region), []), []));
  // Joined in pairs, and the pairs in pairs: a line of text has dozens of regions, and a chain would go through all of it for each.
  while (solids.length > 1) {
    const next: Solid[] = [];
    for (let i = 0; i < solids.length; i += 2) next.push(i + 1 < solids.length ? await booleanStep(ctx, featureId, 'fuse', solids[i]!, solids[i + 1]!) : solids[i]!);
    solids = next;
  }
  const [all] = solids;
  if (all === undefined) throw fail('NO_PROFILE', 'the profile has no regions');
  return all;
}

/** Combines a newly created solid into the feature's body, or makes it a new body. */
/** The part of a creation feature that decides where its solid goes: a new body, or an operation on the target body. */
export interface CreationFeature {
  readonly id: Id;
  readonly operation: BodyOperation;
  readonly target?: Id;
}

/**
 * For a cut beside the body: the same two places in the numbers of its sketch, where the correction has to be written.
 * On a face that looks down or back, y of the sketch runs against the model, and the model numbers alone do not show it.
 */
function besideInSketch(shape: Bounds, body: Bounds, frame: PlaneFrame): string {
  const along = (b: Bounds, d: V3): [number, number] => {
    const at = (up: boolean): number => [0, 1, 2].reduce((sum, k) => sum + ((d[k]! > 0 === up ? b.max[k]! : b.min[k]!) - frame.origin[k]!) * d[k]!, 0);
    return [at(false), at(true)];
  };
  const text = (r: readonly [number, number]): string => r.map((v) => String(Number(v.toFixed(2)) + 0)).join(' to ');
  const apart = (p: readonly [number, number], q: readonly [number, number]): boolean => Math.min(p[1], q[1]) - Math.max(p[0], q[0]) <= 1e-6;
  const out = ([['x', frame.xDir], ['y', yDirOf(frame)]] as const).flatMap(([name, dir]) => {
    const [mine, all] = [along(shape, dir), along(body, dir)];
    if (!apart(mine, all)) return [];
    const back = apart([-mine[1], -mine[0]], all) ? '' : `, so ${name} runs the other way here: put a minus before it`;
    return [` In the numbers of its sketch, the shape is at ${name} ${text(mine)} and the body at ${name} ${text(all)}${back}.`];
  });
  return out.join('');
}

export async function applyCreation(f: CreationFeature, created: Solid, ctx: EvalContext, frame?: PlaneFrame): Promise<FeatureOutput> {
  if (f.operation === 'newBody') {
    return outputOf([{ bodyId: f.id, token: created.token, sessionId: ctx.sessionId, tracked: created.tracked, bounds: created.bounds, solids: created.solids, volume: created.volume }]);
  }
  if (f.target === undefined) throw fail('NO_TARGET', `operation ${f.operation} needs a target body`);
  const found = ctx.bodyFor(f.target);
  if (!found) throw bodyMissing(ctx, f.id, f.target, `body ${f.target} is not available`);
  const label = ctx.doc.features.find((x) => x.id === f.id)?.name ?? f.id;
  const target = refuseUnsewn(found, `The ${f.operation} of "${label}"`);
  const kind: BooleanKind = f.operation === 'join' ? 'fuse' : f.operation === 'cut' ? 'cut' : 'intersect';
  const combined = await booleanStep(ctx, f.id, kind, target, created);
  // A cut in the wrong place must not pass as done. Results without a volume (the fake kernel) cannot tell.
  if (kind === 'cut' && target.volume !== undefined && combined.volume !== undefined && !(Math.abs(combined.volume - target.volume) > CUT_NO_CHANGE * Math.abs(target.volume))) {
    const [a, b] = [created.bounds, target.bounds];
    // The two reach into each other, and still nothing is removed: the place is empty, so to move the sketch is no help.
    if ([0, 1, 2].every((k) => Math.min(a.max[k]!, b.max[k]!) - Math.max(a.min[k]!, b.min[k]!) > 1e-6)) {
      throw fail('CUT_MISSES_BODY', `The cut "${label}" removes nothing: the body has no material there. Its shape is at ${boxText(a)}. If the hole or gap is there already, as it is when the outline was drawn with it, this step is not needed: remove it. Otherwise move the sketch.`);
    }
    throw fail('CUT_MISSES_BODY', `The cut "${label}" removes nothing: its shape is at ${boxText(created.bounds)}, and the body is at ${boxText(target.bounds)}.${(frame && besideInSketch(created.bounds, target.bounds, frame)) || ' Move the sketch, or make the cut go the other way.'}`);
  }
  return outputOf([{ bodyId: target.bodyId, token: combined.token, sessionId: ctx.sessionId, tracked: combined.tracked, bounds: combined.bounds, solids: combined.solids, volume: combined.volume }]);
}

/**
 * The distance a through-all extrusion needs: far enough to pass every corner of the target
 * body's bounds, measured along the frame normal, plus a 1 mm margin. Computed, never fixed.
 */
export function throughAllDistance(frame: PlaneFrame, bounds: Bounds): number {
  const n = frame.normal;
  let far = 0;
  for (const x of [bounds.min[0], bounds.max[0]])
    for (const y of [bounds.min[1], bounds.max[1]])
      for (const z of [bounds.min[2], bounds.max[2]]) {
        const t = (x - frame.origin[0]) * n[0] + (y - frame.origin[1]) * n[1] + (z - frame.origin[2]) * n[2];
        far = Math.max(far, Math.abs(t));
      }
  return far + 1;
}

export function extrudeRange(f: ExtrudeFeature, env: Env, frame: PlaneFrame, throughBounds: Bounds | undefined): { from: number; to: number } {
  const dir = f.direction;
  const ext = f.extent;
  if (ext.kind === 'toFace') throw unsupported('extent to face');
  if (ext.kind === 'toPlane') throw fail('BAD_EXTENT', 'up to a plane is measured by its own range, not by a distance');
  if (ext.kind === 'throughAll') {
    if (dir.kind === 'twoSided') throw fail('BAD_EXTENT', 'through all has no second distance');
    if (throughBounds === undefined) throw fail('NO_TARGET_BODY', 'through all measures the target body, and there is none');
    const far = throughAllDistance(frame, throughBounds);
    if (dir.kind === 'symmetric') return { from: -far, to: far };
    return dir.flip ? { from: -far, to: 0 } : { from: 0, to: far };
  }
  const d1 = positive(ext.distance, LENGTH, env, 'distance');
  switch (dir.kind) {
    case 'oneSide':
      return dir.flip ? { from: -d1, to: 0 } : { from: 0, to: d1 };
    case 'symmetric':
      return { from: -d1 / 2, to: d1 / 2 };
    case 'twoSided': {
      const d2 = ext.distance2 ? scalar(ext.distance2, LENGTH, env) : 0;
      if (d2 < 0) throw fail('NON_POSITIVE', 'the second distance cannot be negative', whole(ext.distance2!.expr));
      return dir.flip ? { from: -d1, to: d2 } : { from: -d2, to: d1 };
    }
  }
}

/**
 * Up to a face: the extrusion runs from the sketch plane to a flat face parallel to it, and then `offset` further. The face
 * is found through its reference, so the extrusion follows the face when the face moves. Refused in words when the face is
 * gone, comes from a later feature, is not flat or not parallel, or leaves no length (the face is at or behind the sketch on the side it goes, and the extra distance does not bring it back in front).
 */
export function toFaceRange(f: ExtrudeFeature, ctx: EvalContext, frame: PlaneFrame): { from: number; to: number } {
  const ext = f.extent;
  if (ext.kind !== 'toFace') throw fail('BAD_EXTENT', 'up to a face is the only extent this range is for');
  const owner = `extrude "${f.name}"`;
  if (f.direction.kind !== 'oneSide') throw fail('BAD_EXTENT', `${owner}: up to a face needs a one-sided extrusion`);
  const lost = `${owner}: the face it goes up to is not in the model any more. Pick it again.`;
  // A face made by a feature after this one is not in the features above it: the document's order tells it from a gone one.
  if (!ctx.upstream(ext.face.featureId)) {
    const order = ctx.doc.features.map((x) => x.id);
    const later = order.indexOf(ext.face.featureId) > order.indexOf(f.id);
    throw later
      ? fail('FACE_LATER', `${owner}: the face it goes up to comes from a feature after this one. Pick a face made before it.`)
      : fail('FACE_LOST', lost);
  }
  const tracked = trackedForRef(ext.face, ctx);
  if (!tracked) throw fail('FACE_LOST', lost);
  const [index] = resolveAll([ext.face], tracked, ctx.resolve);
  const item = tracked.items.find((i) => i.kind === 'face' && i.index === index);
  if (!item) throw fail('FACE_LOST', lost);
  const fp = item.fingerprint;
  if (fp.geom !== 'plane' || !fp.axis || !fp.centroid) throw fail('FACE_NOT_FLAT', `${owner}: the face it goes up to is not flat. Pick a flat face or a plane.`);
  const n = unit([fp.axis[0]!, fp.axis[1]!, fp.axis[2]!]);
  if (!n) throw fail('FACE_NOT_FLAT', `${owner}: the face it goes up to has no normal`);
  const along = n[0] * frame.normal[0] + n[1] * frame.normal[1] + n[2] * frame.normal[2];
  if (Math.abs(Math.abs(along) - 1) > 1e-6) throw fail('FACE_NOT_PARALLEL', `${owner}: the face it goes up to is not parallel to the sketch`);
  // The extra distance may be negative: the extrusion then stops short of the face. Only a total length at or below zero is refused.
  const offset = ext.offset ? scalar(ext.offset, LENGTH, ctx.values) : 0;
  const t = (fp.centroid[0] - frame.origin[0]) * frame.normal[0] + (fp.centroid[1] - frame.origin[1]) * frame.normal[1] + (fp.centroid[2] - frame.origin[2]) * frame.normal[2];
  const reach = (f.direction.flip ? -t : t) + offset;
  if (!(reach > 0)) {
    throw fail('FACE_BEHIND', `${owner}: the extrusion would have no length: the face is at or behind the sketch on the side it goes, or the extra distance takes it back past the sketch. Pick a face further in front, or change the extra distance.`);
  }
  return f.direction.flip ? { from: -reach, to: 0 } : { from: 0, to: reach };
}

/** Bounds of the body an extrude or revolve will combine with, when it has one. */
function targetBoundsOf(f: ExtrudeFeature | RevolveFeature, ctx: EvalContext): Bounds | undefined {
  if (f.operation === 'newBody' || f.target === undefined) return undefined;
  return ctx.bodyFor(f.target)?.bounds;
}

export async function evalExtrude(f: ExtrudeFeature, ctx: EvalContext): Promise<Outcome> {
  const sel = selectProfiles(f.profiles, ctx);
  const range =
    f.extent.kind === 'toFace' ? toFaceRange(f, ctx, sel.frame) : f.extent.kind === 'toPlane' ? toPlaneRange(f, ctx, sel.frame) : extrudeRange(f, ctx.values, sel.frame, targetBoundsOf(f, ctx));
  const created = f.twist ? await twistedRegions(f, f.twist, sel, range, ctx) : await sweepRegions(f.id, sel.regions, ctx, (region) => ({
    op: 'extrude',
    frame: sel.frame,
    region,
    from: range.from,
    to: range.to,
  }));
  return { state: { state: 'ok' }, out: await applyCreation(f, created, ctx, sel.frame) };
}

/** The solid the revolve makes, not yet combined with a body. */
export async function revolveSolid(f: RevolveFeature, ctx: EvalContext): Promise<Solid> {
  const sel = selectProfiles(f.profiles, ctx);
  if (f.axis.sketchId !== sel.sketchId) throw fail('AXIS_SKETCH', 'the revolve axis must be a line of the profile sketch');
  // The axis is the sketch line's, read by the one resolver that Rotate uses (regen/axis.ts), so both agree (P8-06).
  const axis = sketchLineAxis(f.axis, `Revolve "${f.name}"`, ctx);
  const angle = positive(f.angle, ANGLE, ctx.values, 'angle');
  if (angle > 2 * Math.PI + 1e-9) throw fail('BAD_ANGLE', 'the revolve angle cannot exceed a full turn', whole(f.angle.expr));
  return sweepRegions(f.id, sel.regions, ctx, (region) => ({
    op: 'revolve',
    frame: sel.frame,
    region,
    axisOrigin: axis.point,
    axisDir: axis.dir,
    angle,
  }));
}

export async function evalRevolve(f: RevolveFeature, ctx: EvalContext): Promise<Outcome> {
  return { state: { state: 'ok' }, out: await applyCreation(f, await revolveSolid(f, ctx), ctx) };
}

// ---------- reference planes ----------

export function evalReferencePlane(f: ReferencePlaneFeature, ctx: EvalContext): Outcome {
  const spec = f.spec;
  if (spec.method === 'offset') {
    const base = planeFrame(spec.base, ctx);
    const distance = scalar(spec.distance, LENGTH, ctx.values);
    return { state: { state: 'ok' }, out: { bodies: new Map(), frame: offsetFrame(base, distance) } };
  }
  if (spec.method === 'angle') return evalAngledPlane(f, spec, ctx);
  throw unsupported(`reference plane ${spec.method}`);
}

/**
 * An angled plane: the base turned by `angle` about the axis (right-hand rule). The new plane contains the axis, so its
 * origin is the axis point nearest the base origin. The axis must be parallel to the base, or the turn has no plane.
 */
function evalAngledPlane(f: ReferencePlaneFeature, spec: Extract<ReferencePlaneSpec, { method: 'angle' }>, ctx: EvalContext): Outcome {
  const owner = `plane "${f.name}"`;
  const base = planeFrame(spec.base, ctx);
  const axisRef = spec.axis;
  const topo = axisRef.kind === 'edge' ? axisRef.edge : axisRef.kind === 'cylinder' ? axisRef.face : undefined;
  const tracked = topo ? trackedForRef(topo, ctx) : undefined;
  if (topo && !tracked) throw fail('AXIS_LOST', `${owner}: the ${axisRef.kind === 'edge' ? 'edge' : 'face'} it turns about is not in the model any more. Pick it again.`);
  const axis = axisFromRef(axisRef, owner, tracked, ctx);
  const angle = scalar(spec.angle, ANGLE, ctx.values);
  if (Math.abs(angle) < 1e-12) throw fail('ANGLE_ZERO', `${owner}: the angle must not be zero`);
  const n = base.normal;
  const along = n[0] * axis.dir[0] + n[1] * axis.dir[1] + n[2] * axis.dir[2];
  if (Math.abs(along) > 1e-6) throw fail('ANGLE_AXIS_NOT_PARALLEL', `${owner}: its axis must lie parallel to the plane it is measured from`);
  const moved = moveFrame(base, rotation(axis.point, axis.dir, angle));
  const rel: V3 = [base.origin[0] - axis.point[0], base.origin[1] - axis.point[1], base.origin[2] - axis.point[2]];
  const d = rel[0] * axis.dir[0] + rel[1] * axis.dir[1] + rel[2] * axis.dir[2];
  const origin: V3 = [axis.point[0] + axis.dir[0] * d, axis.point[1] + axis.dir[1] * d, axis.point[2] + axis.dir[2] * d];
  return { state: { state: 'ok' }, out: { bodies: new Map(), frame: { origin, xDir: moved.xDir, normal: moved.normal } } };
}

// ---------- edge and face operations ----------

/** Resolves every reference. Any unresolved or ambiguous reference fails the whole feature. */
export function resolveAll(refs: readonly TopoRef[], tracked: TrackedShape, options: ResolveOptions): number[] {
  if (refs.length === 0) throw fail('NO_REFERENCES', 'no topology is selected');
  const targets: number[] = [];
  const issues: RefIssue[] = [];
  for (const ref of refs) {
    const r = resolveRef(ref, tracked, options);
    if (r.state === 'resolved') targets.push(...r.targets);
    else if (r.state === 'ambiguous') issues.push({ ref: ref.key, state: 'ambiguous', candidates: r.candidates });
    else issues.push({ ref: ref.key, state: 'lost' });
  }
  if (issues.length > 0) throw new FeatureFailure({ state: 'referenceIssue', issues });
  // A face the kernel made without a creation label (a loft face whose span cannot be proved) has only its position in the
  // kernel's list to name it by. That is a guess, so it is refused in words, never used.
  for (const index of targets) {
    const item = tracked.items.find((i) => i.kind === 'face' && i.index === index);
    if (item && item.key.includes(UNLABELED)) {
      throw fail('FACE_UNNAMED', 'this face cannot be named for sure, so a sketch or a fillet cannot use it. Pick another face, or a face of a sweep or an extrude.');
    }
  }
  return [...new Set(targets)].sort((a, b) => a - b);
}

/** The key part that marks a face the kernel gave no creation label (provenance.ts keys it "F/unlabeled:<index>"). */
export const UNLABELED = '/unlabeled:';

/** With more edges than this, the search for the ones that work would take too long. */
const MOST_EDGES = 60;

/**
 * All edges at once, as asked. When that fails and there are several, one edge without room must not cost the others their
 * round: halves of the list are tried on top of what already works, so the edges that fail are found one by one. When fewer
 * than half of the edges work, the size is wrong and not an edge, and the first failure stands.
 */
async function asManyEdges(edges: readonly SubshapeAddr[], run: (some: readonly SubshapeAddr[]) => Promise<KernelResult>): Promise<{ result: KernelResult; left: readonly SubshapeAddr[] }> {
  try {
    return { result: await run(edges), left: [] };
  } catch (first) {
    if (!isKernelFailure(first) || first.code !== 'FAILED_OPERATION' || edges.length < 2 || edges.length > MOST_EDGES) throw first;
    let works: readonly SubshapeAddr[] = [];
    let result: KernelResult | undefined;
    const left: SubshapeAddr[] = [];
    const take = async (some: readonly SubshapeAddr[], known = false): Promise<void> => {
      if (left.length * 2 > edges.length) throw first;
      if (!known) {
        try {
          const next = [...works, ...some];
          result = await run(next);
          works = next;
          return;
        } catch (e) {
          if (!isKernelFailure(e) || e.code !== 'FAILED_OPERATION') throw e;
        }
      }
      if (some.length === 1) {
        left.push(some[0]!);
        return;
      }
      const mid = Math.ceil(some.length / 2);
      await take(some.slice(0, mid));
      await take(some.slice(mid));
    };
    await take(edges, true);
    if (!result || left.length * 2 > edges.length) throw first;
    return { result, left };
  }
}

/** Where edges lie, by the steps that made the faces on both sides of each. */
function between(edges: readonly SubshapeAddr[], tracked: TrackedShape): readonly (readonly string[])[] {
  const maker = new Map(tracked.items.flatMap((i) => (i.kind === 'face' ? [[i.key, i.createdBy] as const] : [])));
  return edges.map((e) => {
    const key = tracked.items.find((i) => i.kind === 'edge' && i.index === e.index)?.key ?? '';
    return [...new Set(key.replace(/#.*$/, '').split('&').flatMap((k) => maker.get(k) ?? []))].sort();
  });
}

export async function evalEdgeOp(f: FilletFeature | ChamferFeature, ctx: EvalContext): Promise<Outcome> {
  const found = ctx.bodyFor(f.target);
  if (!found) throw bodyMissing(ctx, f.id, f.target, `body ${f.target} is not available`);
  const input = refuseUnsewn(found, `The ${f.kind} of "${f.name}"`);
  const size = f.kind === 'fillet' ? positive(f.radius, LENGTH, ctx.values, 'radius') : positive(f.distance, LENGTH, ctx.values, 'distance');
  const edges: SubshapeAddr[] = resolveAll(f.edges, input.tracked, ctx.resolve).map((index) => ({ input: 0, kind: 'edge', index }));
  const run = (some: readonly SubshapeAddr[]): Promise<KernelResult> => ctx.kernel(f.kind === 'fillet' ? { op: 'fillet', radius: size, edges: some } : { op: 'chamfer', distance: size, edges: some }, [input.token]);
  const { result, left } = await asManyEdges(edges, run);
  const solid = solidOf(f.id, result, [input.tracked]);
  const skipped = left.length > 0 ? { summary: `${left.length} of ${edges.length} edges stayed sharp: they have no room for this size.`, leftSharp: { of: edges.length, beside: between(left, input.tracked) } } : {};
  return { state: { state: 'ok', ...skipped }, out: outputOf([{ bodyId: input.bodyId, token: solid.token, sessionId: ctx.sessionId, tracked: solid.tracked, bounds: solid.bounds, solids: solid.solids, volume: solid.volume }]) };
}

/**
 * The hint for a shell that fails because a fillet or chamfer touches the open face. Measured in the kernel
 * (apps/web kernel-adapter tests and the document shell-hint test): the shell fails at every thickness then. Shelling
 * first and filleting the rim after works for radii below the wall thickness, so that order is the suggestion.
 */
export const SHELL_AFTER_FILLET_HINT =
  'A fillet or chamfer touches the open face, and the kernel cannot shell the solid at this thickness. Shell first, then fillet the rim: ' +
  'in tests with a 2 mm wall, radii of 0.5 to 1.5 mm built and a radius equal to the wall did not.';

/** True when an edge joins the given face to a fillet or chamfer face. Edge keys are "faceA&faceB"; blend faces carry "/gen:". */
export function blendTouchesFace(tracked: TrackedShape, faceKey: string): boolean {
  return tracked.items.some((item) => {
    if (item.kind !== 'edge' || !item.key.includes('/gen:')) return false;
    return item.key.startsWith(`${faceKey}&`) || item.key.endsWith(`&${faceKey}`);
  });
}

/** A kernel shell failure, with the cause named when a blend touches an open face. Anything else passes through. */
function shellFailure(err: unknown, f: ShellFeature, tracked: TrackedShape): unknown {
  if (!isKernelFailure(err) || err.code !== 'FAILED_OPERATION') return err;
  if (!f.openFaces.some((ref) => blendTouchesFace(tracked, ref.key))) return err;
  // The kernel's own message is kept as it is. The cause is the blend, so the explanation goes in likelyCause.
  return Object.assign(new Error(err.message), {
    name: 'KernelError',
    code: 'FAILED_OPERATION',
    reason: 'SHELL_FAILED',
    likelyCause: SHELL_AFTER_FILLET_HINT,
  });
}

export async function evalShell(f: ShellFeature, ctx: EvalContext): Promise<Outcome> {
  const found = ctx.bodyFor(f.target);
  if (!found) throw bodyMissing(ctx, f.id, f.target, `body ${f.target} is not available`);
  const input = refuseUnsewn(found, `The shell of "${f.name}"`);
  if (f.direction !== 'inward') throw unsupported('outward shell');
  const thickness = positive(f.thickness, LENGTH, ctx.values, 'thickness');
  const openFaces: SubshapeAddr[] = resolveAll(f.openFaces, input.tracked, ctx.resolve).map((index) => ({ input: 0, kind: 'face', index }));
  const result = await ctx.kernel({ op: 'shell', thickness, openFaces }, [input.token]).catch((err: unknown) => {
    throw shellFailure(err, f, input.tracked);
  });
  const solid = solidOf(f.id, result, [input.tracked]);
  return { state: { state: 'ok' }, out: outputOf([{ bodyId: input.bodyId, token: solid.token, sessionId: ctx.sessionId, tracked: solid.tracked, bounds: solid.bounds, solids: solid.solids, volume: solid.volume }]) };
}

export async function evalBoolean(f: BooleanFeature, ctx: EvalContext): Promise<Outcome> {
  const found = ctx.bodyFor(f.target);
  if (!found) throw bodyMissing(ctx, f.id, f.target, `body ${f.target} is not available`);
  const target = refuseUnsewn(found, `The boolean "${f.name}"`);
  if (f.tools.length === 0) throw fail('NO_TOOLS', 'a boolean needs at least one tool body');
  if (f.tools.includes(f.target)) throw fail('SELF_BOOLEAN', 'a body cannot be combined with itself');
  const kind: BooleanKind = f.op === 'union' ? 'fuse' : f.op === 'subtract' ? 'cut' : 'intersect';
  let acc: Solid = target;
  for (const t of f.tools) {
    const tool = ctx.bodyFor(t);
    if (!tool) throw bodyMissing(ctx, f.id, t, `tool body ${t} is not available`);
    refuseUnsewn(tool, `The boolean "${f.name}" (tool body ${t})`);
    acc = await combineStep(ctx, f.id, kind, acc, tool, t);
  }
  return { state: { state: 'ok' }, out: outputOf([{ bodyId: target.bodyId, token: acc.token, sessionId: ctx.sessionId, tracked: acc.tracked, bounds: acc.bounds, solids: acc.solids, volume: acc.volume }]) };
}

// ---------- dispatch ----------

/** Pass-through for suppressed writers: the body they would write is the input body, unchanged. */
export function passThrough(f: Feature, ctx: EvalContext): FeatureOutput | undefined {
  // A suppressed delete part removes nothing, and writes no body, so it is transparent: it outputs no body and blocks nothing.
  if (f.kind === 'deleteBody') return outputOf([]);
  const target = writesTarget(f);
  if (target === undefined) return undefined;
  const input = ctx.bodyFor(target);
  return input ? outputOf([input]) : undefined;
}

function writesTarget(f: Feature): Id | undefined {
  const facts = bodyFacts(f);
  if (facts) return facts.writes;
  if (f.kind === 'pattern') return f.target;
  if (f.kind === 'fillet' || f.kind === 'chamfer' || f.kind === 'shell' || f.kind === 'boolean' || f.kind === 'hole') return f.target;
  if ((f.kind === 'extrude' || f.kind === 'revolve') && f.operation !== 'newBody') return f.target;
  return undefined;
}

/** Evaluates one feature that is not suppressed. Suppression is decided by the regenerator. */
export async function evaluateActive(f: Feature, ctx: EvalContext): Promise<Outcome> {
  switch (f.kind) {
    case 'sketch':
      return evalSketch(f, ctx);
    case 'referencePlane':
      return evalReferencePlane(f, ctx);
    case 'extrude':
      return evalExtrude(f, ctx);
    case 'revolve':
      return evalRevolve(f, ctx);
    case 'fillet':
    case 'chamfer':
      return evalEdgeOp(f, ctx);
    case 'shell':
      return evalShell(f, ctx);
    case 'boolean':
      return evalBoolean(f, ctx);
    case 'hole':
      return evalHole(f, ctx);
    case 'pattern':
      return f.spec.type === 'mirror' ? evalMirror(f, ctx) : evalPattern(f, ctx);
    case 'split':
      return evalSplit(f, ctx);
    case 'deleteBody':
      return evalDeleteBody(f, ctx);
    case 'sweep':
      return evalSweep(f, ctx);
    case 'loft':
      return evalLoft(f, ctx);
    case 'helix':
      return evalHelix(f, ctx);
    case 'thread':
      return evalThread(f, ctx);
    case 'import':
      return evalImport(f, ctx);
    case 'move':
      return evalMove(f, ctx);
    case 'rotate':
      return evalRotate(f, ctx);
    case 'place':
      return evalPlace(f, ctx);
    case 'cable':
      return evalCable(f, ctx);
    case 'channel':
      return evalChannel(f, ctx);
    case 'scale':
      return evalScale(f, ctx);
    case 'rib':
      return evalRib(f, ctx);
    case 'draft':
      return evalDraft(f, ctx);
    case 'thicken':
      return evalThicken(f, ctx);
    case 'surface':
      return evalSurface(f, ctx);
    case 'standardPart':
      return evalStandardPart(f, ctx);
    case 'unknown':
      throw unsupported(f.originalKind);
  }
}

/**
 * Converts an evaluator exception into a feature state. Kernel failures keep their code, and
 * any other exception becomes an INTERNAL error on this feature, so one failing feature never
 * rejects a whole regeneration. Supersession is handled by the caller before this is reached.
 */
export function toState(err: unknown): FeatureState {
  if (err instanceof FeatureFailure) return err.state;
  if (err instanceof ExpressionError) return { state: 'error', code: err.code, message: err.message, span: err.span };
  if (isKernelFailure(err)) {
    const cause = (err as { likelyCause?: unknown }).likelyCause;
    return {
      state: 'error',
      code: 'KERNEL_FAILED',
      kernelCode: err.code,
      message: plainReason((err as { reason?: unknown }).reason),
      ...(typeof cause === 'string' && cause.length > 0 ? { likelyCause: cause } : {}),
    };
  }
  const message = err instanceof Error ? err.message : String(err);
  return { state: 'error', code: 'INTERNAL', message: message || 'unexpected error' };
}
