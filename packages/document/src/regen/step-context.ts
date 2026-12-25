// What every step is built with: the context it reads, the outcome it gives, and how it says that it failed.

import {
  type Dimension,
  type Env,
  evaluateQuantity,
  ExpressionError,
  type Feature,
  type Id,
  type ModelDocument,
  type PlaneFrame,
  type ScalarInput,
  type Span,
  type TopoRef,
} from '@cad/language';
import { plainReason } from './kernel-words';
import { type BlobSource, isKernelFailure, type KernelOp, type KernelResult, type ShapeToken } from '../contracts/kernel';
import type { SolveOptions, SolveRequest, SolveResult } from '../contracts/solver';
import { type ResolveOptions, resolveRef, type TrackedShape } from '../provenance/provenance';
import type { HelixCurve } from './kinds/helix';
import type { BodyState, FeatureState, RefIssue, SketchOutput } from './types';
import type { ThreadDrawing } from './thread-drawing';

/** What a successful feature evaluation produced. */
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

export function unsupported(kind: string): FeatureFailure {
  return new FeatureFailure({ state: 'unsupported', kind });
}

export function whole(expr: string): Span {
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
