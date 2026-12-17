// Delete part (P7-00 kind `deleteBody`; built in P7-01). It removes whole bodies from the tree at this point. It makes no geometry.
// Suppressing it, or deleting the step, brings the bodies back. A later step that needs a removed body is refused in words
// (see body-missing.ts).
import type { DeleteBodyFeature } from '../../schema/types';
import { outputOf, fail, type EvalContext, type Outcome } from '../features';
import { nameOf } from '../body-missing';

export async function evalDeleteBody(f: DeleteBodyFeature, ctx: EvalContext): Promise<Outcome> {
  for (const bodyId of f.bodies) {
    if (!ctx.bodyFor(bodyId)) {
      throw fail('DELETE_NO_BODY', `"${f.name}": the body ${nameOf(ctx, bodyId)} is not in the model at this point, so there is nothing to delete. Remove it from this step, or move the step.`);
    }
  }
  return { state: { state: 'ok' }, out: outputOf([]) };
}
