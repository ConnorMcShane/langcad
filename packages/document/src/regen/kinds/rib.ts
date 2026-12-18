// Rib (P8-02, kind `rib`). An open chain of sketch curves is made into a wall: a sheet `depth` long along the sketch normal (against
// it when flipped), thickened to `thickness`. `centred` puts half the thickness on each side of the chain; `oneSide` and `otherSide`
// put all of it on the left or the right of the chain, as seen from the sketch normal. The wall is joined to the target body,
// which it must touch across a face (an edge or a point is refused, as a tangent join is).
import { isKernelFailure, type KernelOp } from '../../contracts/kernel';
import { LENGTH } from '../../expr';
import type { RibFeature } from '../../schema/types';
import { bodyMissing } from '../body-missing';
import { applyCreation, booleanStep, fail, positive, solidOf, type EvalContext, type Outcome, type Solid } from '../features';
import { contactOf } from '../touches';
import { kernelWords } from './creation-errors';
import { chainSketchOf, depthVector, sheetChainOf, thicknessSign } from './sheet-chain';

export async function evalRib(f: RibFeature, ctx: EvalContext): Promise<Outcome> {
  const owner = `rib "${f.name}"`;
  const thickness = positive(f.thickness, LENGTH, ctx.values, 'thickness');
  const depth = positive(f.depth, LENGTH, ctx.values, 'depth');
  const target = ctx.bodyFor(f.target);
  if (!target) throw bodyMissing(ctx, f.id, f.target, `body ${f.target} is not available`);
  const sketch = chainSketchOf(f.sketchId, ctx, owner);
  const chain = sheetChainOf(sketch, f.curves, owner, false);
  const d = depthVector(sketch.frame.normal, depth, f.flip);

  let strip: Solid;
  try {
    const sheet = await ctx.kernel({ op: 'chainSheet', start: chain.start, segments: chain.segments, depth: d } satisfies KernelOp, []);
    if (f.placement === 'centred') {
      // Half the thickness each way from the sheet, then the two halves fused on the chain.
      const plus = await ctx.kernel({ op: 'thickenSheet', thickness: thickness / 2 }, [sheet.shape]);
      const minus = await ctx.kernel({ op: 'thickenSheet', thickness: -thickness / 2 }, [sheet.shape]);
      strip = await booleanStep(ctx, f.id, 'fuse', solidOf(f.id, plus, []), solidOf(f.id, minus, []));
    } else {
      const r = await ctx.kernel({ op: 'thickenSheet', thickness: thicknessSign(f.placement, f.flip) * thickness }, [sheet.shape]);
      strip = solidOf(f.id, r, []);
    }
  } catch (err: unknown) {
    if (isKernelFailure(err)) throw kernelWords(err, f.name, 'The rib');
    throw err;
  }

  const contact = contactOf(target.bounds, strip.bounds);
  if (contact === 'apart') throw fail('RIB_APART', `${owner}: the rib does not reach its body. Move the sketch so that the rib meets the body, or pick another body.`);
  if (contact === 'edge') {
    throw fail('RIB_EDGE', `${owner}: the rib touches its body only along an edge or at a point, so there is nothing to join. Move the sketch so that the rib overlaps the body.`);
  }
  try {
    return { state: { state: 'ok' }, out: await applyCreation({ id: f.id, operation: 'join', target: f.target }, strip, ctx) };
  } catch (err: unknown) {
    if (isKernelFailure(err)) throw kernelWords(err, f.name, 'The rib');
    throw err;
  }
}
