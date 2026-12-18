// Scale (P8-00 kind `scale`; built in P8-01). Scales a body uniformly by `factor` (a plain number above zero) about the model origin
// (ADR-015). A uniform factor k multiplies every length by k and the volume by k cubed. With `copy` the scaled body is a new body with
// this feature's id, and the target stays where it was.
import type { ScaleFeature } from '../../schema/types';
import { DIMENSIONLESS } from '../../expr';
import { fail, scalar, type EvalContext, type Outcome } from '../features';
import { transformBody } from './body-transform';

export async function evalScale(f: ScaleFeature, ctx: EvalContext): Promise<Outcome> {
  return transformBody(
    {
      featureId: f.id,
      name: f.name,
      label: 'Scale',
      target: f.target,
      copy: f.copy,
      cause: 'The factor may be so small that the body would flatten, or so large that the body runs past the kernel size limit.',
    },
    ctx,
    () => {
      const k = scalar(f.factor, DIMENSIONLESS, ctx.values);
      if (!(k > 0) || !Number.isFinite(k)) {
        throw fail('SCALE_FACTOR', `Scale "${f.name}": the factor must be a number greater than zero, got ${k}. A factor of 1 keeps the size.`);
      }
      return { m: [k, 0, 0, 0, k, 0, 0, 0, k], t: [0, 0, 0] };
    },
  );
}
