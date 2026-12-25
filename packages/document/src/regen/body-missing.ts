// A step that needs a body the tree no longer has. When a delete part step removed it, the refusal says which step and what to do.
import type { Id } from '@cad/language';
import { fail, type EvalContext, type FeatureFailure } from './step-context';

/** The name of a feature, or of the body it made (a body is named by the feature that made it). */
export function nameOf(ctx: EvalContext, id: Id): string {
  return ctx.doc.features.find((f) => f.id === id)?.name ?? id;
}

/**
 * The refusal for a step (`featureId`) whose body (`bodyId`) is not available. An earlier active delete part step that
 * removed the body is named. Otherwise the message is the one the step always gave.
 */
export function bodyMissing(ctx: EvalContext, featureId: Id, bodyId: Id, fallback: string): FeatureFailure {
  const order = ctx.doc.features.map((x) => x.id);
  const at = order.indexOf(featureId);
  const remover = ctx.doc.features.find((f) => f.kind === 'deleteBody' && !f.suppressed && f.bodies.includes(bodyId) && order.indexOf(f.id) < at);
  if (remover) {
    return fail(
      'BODY_DELETED',
      `This step needs the body ${nameOf(ctx, bodyId)}, but "${remover.name}" deleted it earlier in the tree. Move this step above that delete, or suppress or delete that step.`,
    );
  }
  return fail('NO_TARGET_BODY', fallback);
}
