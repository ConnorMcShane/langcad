// Move (P8-00 kind `move`; built in P8-01). Translates a body by an offset of three lengths, each of any sign, zero included (ADR-015).
// With `copy` the moved body is a new body with this feature's id, and the target stays where it was. Without it the target moves.
import type { MoveFeature } from '../../schema/types';
import { LENGTH } from '../../expr';
import { fail, scalar, type EvalContext, type Outcome } from '../features';
import { translation } from '../transforms';
import { transformBody } from './body-transform';

export async function evalMove(f: MoveFeature, ctx: EvalContext): Promise<Outcome> {
  const component = (axis: 'X' | 'Y' | 'Z', value: number): number => {
    if (!Number.isFinite(value)) throw fail('MOVE_OFFSET', `Move "${f.name}": the offset along ${axis} is not a finite length`);
    return value;
  };
  return transformBody(
    { featureId: f.id, name: f.name, label: 'Move', target: f.target, copy: f.copy, cause: 'The offset may be too large for the model, or the body may not be a closed solid.' },
    ctx,
    () => translation([component('X', scalar(f.offset.x, LENGTH, ctx.values)), component('Y', scalar(f.offset.y, LENGTH, ctx.values)), component('Z', scalar(f.offset.z, LENGTH, ctx.values))]),
  );
}
