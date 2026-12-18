// Rotate (P8-00 kind `rotate`; built in P8-01). Turns a body by `angle` (radians in the store, any sign, zero is the identity) about
// `axis`: an origin axis, a straight edge's direction, or a cylinder's axis (ADR-015). The axis is read from the target body as it is
// before this step. With `copy` the turned body is a new body with this feature's id, and the target stays where it was.
import type { RotateFeature } from '../../schema/types';
import { ANGLE } from '../../expr';
import { fail, scalar, type EvalContext, type Outcome } from '../features';
import { axisFromRef } from '../axis';
import { rotation } from '../transforms';
import { transformBody } from './body-transform';

export async function evalRotate(f: RotateFeature, ctx: EvalContext): Promise<Outcome> {
  return transformBody(
    {
      featureId: f.id,
      name: f.name,
      label: 'Rotate',
      target: f.target,
      copy: f.copy,
      cause: 'The axis may not lie along a straight edge or a cylinder of this body, or the body may not be a closed solid.',
    },
    ctx,
    (input) => {
      const angle = scalar(f.angle, ANGLE, ctx.values);
      if (!Number.isFinite(angle)) throw fail('ROTATE_ANGLE', `Rotate "${f.name}": the angle is not a finite number`);
      const axis = axisFromRef(f.axis, `Rotate "${f.name}"`, input.tracked, ctx);
      return rotation(axis.point, axis.dir, angle);
    },
  );
}
