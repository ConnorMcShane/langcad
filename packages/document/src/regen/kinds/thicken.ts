// Thicken (P8-02, kind `thicken`). A solid's chosen faces move outward or inward along their normals, so the body gains or loses
// a wall of the thickness. A sheet body (no solid: `solids` is 0) is thickened whole into a solid, on its normal's side when
// outward. Writes the target body. A kernel refusal is a plain sentence naming the feature.
import { isKernelFailure, type KernelResult, type SubshapeAddr } from '../../contracts/kernel';
import { LENGTH } from '../../expr';
import type { ThickenFeature } from '../../schema/types';
import { bodyMissing } from '../body-missing';
import { positive, refuseUnsewn, resolveAll, solidOf, type EvalContext, type Outcome } from '../features';
import { kernelWords } from './creation-errors';
import { bodyOutput } from './sheet-chain';

export async function evalThicken(f: ThickenFeature, ctx: EvalContext): Promise<Outcome> {
  const found = ctx.bodyFor(f.target);
  if (!found) throw bodyMissing(ctx, f.id, f.target, `body ${f.target} is not available`);
  const input = refuseUnsewn(found, `The thicken of "${f.name}"`);
  const t = positive(f.thickness, LENGTH, ctx.values, 'thickness');
  // Outward is the direction a face moves out of the material: for a solid that is away from it; for a sheet, its normal's side.
  const sign = f.direction === 'outward' ? 1 : -1;
  const positions = resolveAll(f.faces, input.tracked, ctx.resolve);
  const sheet = input.solids === 0;
  let r: KernelResult;
  try {
    r = sheet
      ? await ctx.kernel({ op: 'thickenSheet', thickness: sign * t }, [input.token])
      : await ctx.kernel(
          { op: 'offsetFaces', faces: positions.map((index): SubshapeAddr => ({ input: 0, kind: 'face', index })), distance: sign * t },
          [input.token],
        );
  } catch (err: unknown) {
    if (isKernelFailure(err)) throw kernelWords(err, f.name, 'The thicken');
    throw err;
  }
  return { state: { state: 'ok' }, out: bodyOutput(input.bodyId, solidOf(f.id, r, [input.tracked]), ctx) };
}
