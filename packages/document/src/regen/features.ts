// Per-feature evaluators. Each one reads its inputs from an EvalContext, asks the kernel or the
// solver for work through that context, and returns a state plus an optional output. Nothing here
// stores anything: caching, ordering and commits belong to the regenerator.

import type { Span } from '../core/diagnostics';
import { ExpressionError, type Env, ANGLE, LENGTH, type Dimension, evaluateQuantity } from '../expr';
import { KernelError, type KernelOp, type KernelResult, type PlaneFrame, type ProfileCurve, type ProfileRegion, type ShapeToken, type SubshapeAddr, type V3 } from '../contracts/kernel';
import type { SolveRequest, SolveResult, SolverConstraintKind, SolverEntity, SolverConstraint } from '../contracts/solver';
import { curvesFromSolved, detectProfiles, regionKey, sortedUnique, type DetectedRegion, type DetectedLoop, type LoopPiece, type ProfileAnalysis, type ProfileIssue } from '../sketch/profiles';
import { resolveRef, trackShape, type ResolveOptions, type TrackedShape } from '../provenance/provenance';
import type {
  ChamferFeature,
  Feature,
  FilletFeature,
  ExtrudeFeature,
  Id,
  ModelDocument,
  PlaneRef,
  ProfileRef,
  RevolveFeature,
  ScalarInput,
  SketchConstraintKind,
  SketchFeature,
  ShellFeature,
  TopoRef,
  BooleanFeature,
  ReferencePlaneFeature,
} from '../schema/types';
import { ORIGIN_FRAMES, localToModel, offsetFrame, unitVector } from './frames';
import type { BodyState, RefIssue, FeatureState, SketchOutput } from './types';

/** What a successful feature evaluation produced. */
export interface FeatureOutput {
  readonly bodies: ReadonlyMap<Id, BodyState>;
  /** Only reference planes publish a frame. Sketches publish one inside `sketch`. */
  readonly frame?: PlaneFrame;
  readonly sketch?: SketchOutput;
}

export interface Outcome {
  readonly state: FeatureState;
  readonly out?: FeatureOutput;
}

export interface EvalContext {
  readonly doc: ModelDocument;
  readonly features: ReadonlyMap<Id, Feature>;
  readonly values: Env;
  readonly resolve: ResolveOptions;
  readonly sessionId: string;
  /** Kernel call, gated by supersession and counted by the regenerator. */
  readonly kernel: (op: KernelOp, inputs: readonly ShapeToken[]) => Promise<KernelResult>;
  /** Solver call, gated the same way. */
  readonly solve: (req: SolveRequest) => Promise<SolveResult>;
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

function fail(code: string, message: string, span?: Span): FeatureFailure {
  return new FeatureFailure({ state: 'error', code, message, span });
}

function unsupported(kind: string): FeatureFailure {
  return new FeatureFailure({ state: 'unsupported', kind });
}

function whole(expr: string): Span {
  return { start: 0, end: expr.length };
}

function scalar(input: ScalarInput, expected: Dimension, env: Env): number {
  return evaluateQuantity(input.expr, env, expected).value;
}

function positive(input: ScalarInput, expected: Dimension, env: Env, what: string): number {
  const v = scalar(input, expected, env);
  if (!(v > 0)) throw fail('NON_POSITIVE', `${what} must be greater than zero`, whole(input.expr));
  return v;
}

function outputOf(bodies: readonly BodyState[], extra?: Partial<FeatureOutput>): FeatureOutput {
  return { bodies: new Map(bodies.map((b) => [b.bodyId, b] as const)), ...extra };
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
      throw unsupported('sketch on a face');
  }
}

/** Maps a schema constraint to the solver shape, evaluating its dimension in canonical units. */
export function toSolverKind(k: SketchConstraintKind, env: Env): SolverConstraintKind {
  switch (k.kind) {
    case 'distance':
    case 'horizontalDistance':
    case 'verticalDistance':
      return { kind: k.kind, a: k.a, b: k.b, value: scalar(k.value, LENGTH, env) };
    case 'radius':
    case 'diameter':
      return { kind: k.kind, entity: k.entity, value: scalar(k.value, LENGTH, env) };
    case 'angle':
      return { kind: 'angle', a: k.a, b: k.b, value: scalar(k.value, ANGLE, env) };
    default:
      return k;
  }
}

export async function evalSketch(f: SketchFeature, ctx: EvalContext): Promise<Outcome> {
  const frame = planeFrame(f.plane, ctx);
  const entities: SolverEntity[] = [...f.entities];
  const constraints: SolverConstraint[] = [];
  for (const c of f.constraints) {
    if (!c.enabled) continue;
    try {
      constraints.push({ id: c.id, constraint: toSolverKind(c.constraint, ctx.values) });
    } catch (err) {
      if (err instanceof ExpressionError) {
        throw new FeatureFailure({ state: 'error', code: err.code, message: `constraint ${c.id}: ${err.message}`, span: err.span, constraintIds: [c.id] });
      }
      throw err;
    }
  }
  const res = await ctx.solve({ entities, constraints });
  if (res.status === 'conflicting') {
    throw new FeatureFailure({
      state: 'error',
      code: 'SKETCH_CONFLICT',
      message: `conflicting constraints: ${res.conflicting.join(', ')}`,
      constraintIds: res.conflicting,
    });
  }
  if (res.status === 'failed') throw fail('SKETCH_NOT_SOLVED', 'the sketch solver did not converge');

  let analysis: ProfileAnalysis;
  try {
    analysis = detectProfiles(curvesFromSolved(entities, res.points, res.radii));
  } catch (err) {
    throw fail('SKETCH_INCOMPLETE', (err as Error).message);
  }
  const sketch: SketchOutput = {
    frame,
    status: res.status,
    dof: res.dof,
    redundant: res.redundant,
    points: res.points,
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
  }
}

function loopCurves(loop: DetectedLoop): ProfileCurve[] {
  return loop.pieces.map(toCurve);
}

function toProfileRegion(r: DetectedRegion): ProfileRegion {
  return { outer: loopCurves(r.outer), holes: r.holes.map(loopCurves) };
}

interface SelectedProfile {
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

/** Combines a newly created solid into the feature's body, or makes it a new body. */
async function applyCreation(f: ExtrudeFeature | RevolveFeature, created: KernelResult, ctx: EvalContext): Promise<FeatureOutput> {
  if (f.operation === 'newBody') {
    return outputOf([{ bodyId: f.id, token: created.shape, sessionId: ctx.sessionId, tracked: trackShape(f.id, created, []) }]);
  }
  if (f.target === undefined) throw fail('NO_TARGET', `operation ${f.operation} needs a target body`);
  const target = ctx.bodyFor(f.target);
  if (!target) throw fail('NO_TARGET_BODY', `body ${f.target} is not available`);
  const tool: TrackedShape = trackShape(f.id, created, []);
  const kind = f.operation === 'join' ? 'fuse' : f.operation === 'cut' ? 'cut' : 'common';
  const combined = await ctx.kernel({ op: 'boolean', kind }, [target.token, created.shape]);
  return outputOf([
    {
      bodyId: target.bodyId,
      token: combined.shape,
      sessionId: ctx.sessionId,
      tracked: trackShape(f.id, combined, [target.tracked, tool]),
    },
  ]);
}

function extrudeRange(f: ExtrudeFeature, env: Env): { from: number; to: number | null } {
  const dir = f.direction;
  const ext = f.extent;
  if (ext.kind === 'toFace') throw unsupported('extent to face');
  if (ext.kind === 'throughAll') {
    if (dir.kind !== 'oneSide' || dir.flip) throw fail('BAD_EXTENT', 'through all needs a one-sided extrusion in the normal direction');
    return { from: 0, to: null };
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

export async function evalExtrude(f: ExtrudeFeature, ctx: EvalContext): Promise<Outcome> {
  const sel = selectProfiles(f.profiles, ctx);
  const range = extrudeRange(f, ctx.values);
  const created = await ctx.kernel({ op: 'extrude', frame: sel.frame, regions: sel.regions, from: range.from, to: range.to }, []);
  return { state: { state: 'ok' }, out: await applyCreation(f, created, ctx) };
}

export async function evalRevolve(f: RevolveFeature, ctx: EvalContext): Promise<Outcome> {
  const sel = selectProfiles(f.profiles, ctx);
  if (f.axis.sketchId !== sel.sketchId) throw fail('AXIS_SKETCH', 'the revolve axis must be a line of the profile sketch');
  const axisFeature = ctx.features.get(f.axis.sketchId);
  const line =
    axisFeature?.kind === 'sketch' ? axisFeature.entities.find((e) => e.id === f.axis.lineId && e.kind === 'line') : undefined;
  if (!line || line.kind !== 'line') throw fail('AXIS_INVALID', `axis line ${f.axis.lineId} is not a line of the sketch`);
  const p0 = sel.sketch.points[line.start];
  const p1 = sel.sketch.points[line.end];
  if (!p0 || !p1) throw fail('AXIS_INVALID', 'the axis line has no solved end points');
  const axisOrigin = localToModel(sel.frame, [p0.x, p0.y]);
  const far = localToModel(sel.frame, [p1.x, p1.y]);
  const delta: V3 = [far[0] - axisOrigin[0], far[1] - axisOrigin[1], far[2] - axisOrigin[2]];
  if (Math.hypot(...delta) === 0) throw fail('AXIS_INVALID', 'the axis line has zero length');
  const angle = positive(f.angle, ANGLE, ctx.values, 'angle');
  if (angle > 2 * Math.PI + 1e-9) throw fail('BAD_ANGLE', 'the revolve angle cannot exceed a full turn', whole(f.angle.expr));
  const created = await ctx.kernel(
    { op: 'revolve', frame: sel.frame, regions: sel.regions, axisOrigin, axisDir: unitVector(delta), angle },
    [],
  );
  return { state: { state: 'ok' }, out: await applyCreation(f, created, ctx) };
}

// ---------- reference planes ----------

export function evalReferencePlane(f: ReferencePlaneFeature, ctx: EvalContext): Outcome {
  const spec = f.spec;
  if (spec.method !== 'offset') throw unsupported(`reference plane ${spec.method}`);
  const base = planeFrame(spec.base, ctx);
  const distance = scalar(spec.distance, LENGTH, ctx.values);
  return { state: { state: 'ok' }, out: { bodies: new Map(), frame: offsetFrame(base, distance) } };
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
  return [...new Set(targets)].sort((a, b) => a - b);
}

export async function evalEdgeOp(f: FilletFeature | ChamferFeature, ctx: EvalContext): Promise<Outcome> {
  const input = ctx.bodyFor(f.target);
  if (!input) throw fail('NO_TARGET_BODY', `body ${f.target} is not available`);
  const size = f.kind === 'fillet' ? positive(f.radius, LENGTH, ctx.values, 'radius') : positive(f.distance, LENGTH, ctx.values, 'distance');
  const edges: SubshapeAddr[] = resolveAll(f.edges, input.tracked, ctx.resolve).map((index) => ({ input: 0, kind: 'edge', index }));
  const op: KernelOp = f.kind === 'fillet' ? { op: 'fillet', radius: size, edges } : { op: 'chamfer', distance: size, edges };
  const result = await ctx.kernel(op, [input.token]);
  const body: BodyState = { bodyId: input.bodyId, token: result.shape, sessionId: ctx.sessionId, tracked: trackShape(f.id, result, [input.tracked]) };
  return { state: { state: 'ok' }, out: outputOf([body]) };
}

export async function evalShell(f: ShellFeature, ctx: EvalContext): Promise<Outcome> {
  const input = ctx.bodyFor(f.target);
  if (!input) throw fail('NO_TARGET_BODY', `body ${f.target} is not available`);
  const thickness = positive(f.thickness, LENGTH, ctx.values, 'thickness');
  const openFaces: SubshapeAddr[] = resolveAll(f.openFaces, input.tracked, ctx.resolve).map((index) => ({ input: 0, kind: 'face', index }));
  const result = await ctx.kernel({ op: 'shell', thickness, inward: f.direction === 'inward', openFaces }, [input.token]);
  const body: BodyState = { bodyId: input.bodyId, token: result.shape, sessionId: ctx.sessionId, tracked: trackShape(f.id, result, [input.tracked]) };
  return { state: { state: 'ok' }, out: outputOf([body]) };
}

export async function evalBoolean(f: BooleanFeature, ctx: EvalContext): Promise<Outcome> {
  const target = ctx.bodyFor(f.target);
  if (!target) throw fail('NO_TARGET_BODY', `body ${f.target} is not available`);
  if (f.tools.length === 0) throw fail('NO_TOOLS', 'a boolean needs at least one tool body');
  if (f.tools.includes(f.target)) throw fail('SELF_BOOLEAN', 'a body cannot be combined with itself');
  const tools: BodyState[] = [];
  for (const t of f.tools) {
    const b = ctx.bodyFor(t);
    if (!b) throw fail('NO_TOOL_BODY', `tool body ${t} is not available`);
    tools.push(b);
  }
  const kind = f.op === 'union' ? 'fuse' : f.op === 'subtract' ? 'cut' : 'common';
  const result = await ctx.kernel({ op: 'boolean', kind }, [target.token, ...tools.map((t) => t.token)]);
  const body: BodyState = {
    bodyId: target.bodyId,
    token: result.shape,
    sessionId: ctx.sessionId,
    tracked: trackShape(f.id, result, [target.tracked, ...tools.map((t) => t.tracked)]),
  };
  return { state: { state: 'ok' }, out: outputOf([body]) };
}

// ---------- dispatch ----------

/** Pass-through for suppressed writers: the body they would write is the input body, unchanged. */
export function passThrough(f: Feature, ctx: EvalContext): FeatureOutput | undefined {
  const target = writesTarget(f);
  if (target === undefined) return undefined;
  const input = ctx.bodyFor(target);
  return input ? outputOf([input]) : undefined;
}

function writesTarget(f: Feature): Id | undefined {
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
      throw unsupported('hole');
    case 'pattern':
      throw unsupported('pattern');
    case 'unknown':
      throw unsupported(f.originalKind);
  }
}

/** Converts an evaluator exception into a feature state. Supersession and bugs are rethrown. */
export function toState(err: unknown): FeatureState {
  if (err instanceof FeatureFailure) return err.state;
  if (err instanceof ExpressionError) return { state: 'error', code: err.code, message: err.message, span: err.span };
  if (err instanceof KernelError) return { state: 'error', code: 'KERNEL_FAILED', message: err.message };
  throw err;
}
