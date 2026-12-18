// The shared run of the three body-moving steps (P8-01): move, rotate and scale. Each one is the kernel's transform operation with
// its own 3x4 matrix (ADR-015). With `copy` the moved body is a new body with the feature's id, and the target stays where it
// was. Without it the target body itself moves. The kernel keeps the history of every face and edge, so a step after the move
// can still name them (ADR-012). A mesh that does not close is refused, as a mirror is: moving it is not a solid operation.

import type { Id } from '../../schema/types';
import { isKernelFailure, type KernelResult } from '../../contracts/kernel';
import { trackShape } from '../../provenance/provenance';
import { bodyMissing } from '../body-missing';
import { FeatureFailure, outputOf, refuseUnsewn, type EvalContext, type Outcome } from '../features';
import { plainReason } from '../kernel-words';
import { matrix12, type Transform } from '../transforms';
import type { BodyState } from '../types';

export interface BodyStep {
  readonly featureId: Id;
  /** The feature's name as the user sees it ("Move 1"). Every refusal names it. */
  readonly name: string;
  /** The kind in words, capitalised ("Move", "Rotate", "Scale"). */
  readonly label: string;
  readonly target: Id;
  readonly copy: boolean;
  /** The likely cause in plain words, given when the kernel refuses the transform. */
  readonly cause: string;
}

/**
 * Runs one body-moving step. `transformOf` is called once the target body is known, so it can read the body's topology (an axis
 * named by an edge). It returns the affine map; the kernel does the rest.
 */
export async function transformBody(step: BodyStep, ctx: EvalContext, transformOf: (input: BodyState) => Transform): Promise<Outcome> {
  const found = ctx.bodyFor(step.target);
  if (!found) {
    throw bodyMissing(ctx, step.featureId, step.target, `${step.label} "${step.name}" has no body to change: body ${step.target} is not available`);
  }
  const input = refuseUnsewn(found, `${step.label} "${step.name}"`);
  const tr = transformOf(input);
  let moved: KernelResult;
  try {
    moved = await ctx.kernel({ op: 'transform', matrix: matrix12(tr) }, [input.token]);
  } catch (err) {
    throw stepFailure(step, err);
  }
  const body: BodyState = {
    bodyId: step.copy ? step.featureId : step.target,
    token: moved.shape,
    sessionId: ctx.sessionId,
    tracked: trackShape(step.featureId, moved, [input.tracked]),
    bounds: moved.bounds,
    solids: moved.solids,
    volume: moved.volume,
    // The parts of an imported body (its names and colours) move with it; they are not changed by a transform.
    ...(input.parts ? { parts: input.parts } : {}),
  };
  return { state: { state: 'ok' }, out: outputOf([body]) };
}

/** A kernel refusal of the transform, in plain words, with the kernel's own cause kept after the likely cause of the step. */
function stepFailure(step: BodyStep, err: unknown): unknown {
  if (!isKernelFailure(err)) return err;
  const kernelCause = (err as { likelyCause?: unknown }).likelyCause;
  const likelyCause = typeof kernelCause === 'string' && kernelCause.length > 0 ? `${step.cause} The kernel says: ${kernelCause}` : step.cause;
  return new FeatureFailure({
    state: 'error',
    code: 'KERNEL_FAILED',
    kernelCode: err.code,
    message: `${step.label} "${step.name}": ${plainReason((err as { reason?: unknown }).reason)}`,
    likelyCause,
  });
}
