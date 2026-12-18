// Surface (P8-02, kind `surface`). An open or closed chain of sketch curves is swept `depth` along the sketch normal (against it when
// flipped) into a sheet body with this feature's id. The sheet has faces and area, and no volume. A closed chain makes a tube of
// faces with no caps, which is still a sheet.
import { isKernelFailure, type KernelOp } from '../../contracts/kernel';
import { LENGTH } from '../../expr';
import type { SurfaceFeature } from '../../schema/types';
import { applyCreation, positive, solidOf, type EvalContext, type Outcome } from '../features';
import { kernelWords } from './creation-errors';
import { chainSketchOf, depthVector, sheetChainOf } from './sheet-chain';

export async function evalSurface(f: SurfaceFeature, ctx: EvalContext): Promise<Outcome> {
  const owner = `surface "${f.name}"`;
  const depth = positive(f.depth, LENGTH, ctx.values, 'depth');
  const sketch = chainSketchOf(f.sketchId, ctx, owner);
  const chain = sheetChainOf(sketch, f.curves, owner, true);
  const d = depthVector(sketch.frame.normal, depth, f.flip);
  let r;
  try {
    r = await ctx.kernel({ op: 'chainSheet', start: chain.start, segments: chain.segments, depth: d, closed: chain.closed } satisfies KernelOp, []);
  } catch (err: unknown) {
    if (isKernelFailure(err)) throw kernelWords(err, f.name, 'The surface');
    throw err;
  }
  return { state: { state: 'ok' }, out: await applyCreation({ id: f.id, operation: 'newBody' }, solidOf(f.id, r, []), ctx) };
}
