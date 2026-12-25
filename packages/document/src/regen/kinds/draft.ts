// Draft (P8-02, kind `draft`). The chosen faces of a solid are tilted by `angle` about the pull direction, each held where it
// meets the neutral plane. A face lying across the pull (its normal along the pull, a top or bottom face) cannot be tilted, and is
// refused in words before the kernel is asked.
// Writes the target body.
import { ANGLE, type DraftFeature, type V3 } from '@cad/language';
import { isKernelFailure, type SubshapeAddr } from '../../contracts/kernel';
import { axisFromRef, trackedForRef } from '../axis';
import { bodyMissing } from '../body-missing';
import { fail, positive, refuseUnsewn, resolveAll, type EvalContext, type Outcome } from '../step-context';
import { planeFrame } from '../planes';
import { solidOf } from '../solids';
import { unit } from '../transforms';
import { kernelWords } from './creation-errors';
import { bodyOutput } from './sheet-chain';

/** A face whose normal is this close to the pull direction (a dot product) lies across the pull. */
const PARALLEL_DOT = 1 - 1e-6;

export async function evalDraft(f: DraftFeature, ctx: EvalContext): Promise<Outcome> {
  const owner = `draft "${f.name}"`;
  const found = ctx.bodyFor(f.target);
  if (!found) throw bodyMissing(ctx, f.id, f.target, `body ${f.target} is not available`);
  const input = refuseUnsewn(found, `The draft of "${f.name}"`);
  if (input.solids === 0) throw fail('DRAFT_SHEET', `${owner}: a draft needs a solid body, and this body is a sheet. Pick a solid to draft.`);
  const angle = positive(f.angle, ANGLE, ctx.values, 'draft angle');
  if (angle >= Math.PI / 2) throw fail('DRAFT_ANGLE', `${owner}: the draft angle must be below 90 degrees. At 90 degrees the faces lie flat across the pull, so they cannot be drafted.`);
  const positions = resolveAll(f.faces, input.tracked, ctx.resolve);

  const topo = f.pull.kind === 'edge' ? f.pull.edge : f.pull.kind === 'cylinder' ? f.pull.face : undefined;
  const pullTracked = topo ? trackedForRef(topo, ctx) : undefined;
  const pull = axisFromRef(f.pull, owner, pullTracked, ctx);
  const neutral = planeFrame(f.neutral, ctx);

  for (const index of positions) {
    const item = input.tracked.items.find((i) => i.kind === 'face' && i.index === index);
    const fp = item?.fingerprint;
    if (fp?.geom !== 'plane' || !fp.axis) continue;
    const n = unit([fp.axis[0]!, fp.axis[1]!, fp.axis[2]!]);
    if (n && Math.abs(n[0] * pull.dir[0] + n[1] * pull.dir[1] + n[2] * pull.dir[2]) > PARALLEL_DOT) {
      throw fail('DRAFT_ACROSS_PULL', `${owner}: one of the faces lies across the pull direction (a top or bottom face), so it cannot be tilted. Pick the side faces, which the pull crosses.`);
    }
  }

  const faces = positions.map((index): SubshapeAddr => ({ input: 0, kind: 'face', index }));
  const direction: V3 = [...pull.dir];
  let r;
  try {
    r = await ctx.kernel({ op: 'draft', faces, angle, direction, neutral: { origin: [...neutral.origin], normal: [...neutral.normal] } }, [input.token]);
  } catch (err: unknown) {
    if (isKernelFailure(err)) throw kernelWords(err, f.name, 'The draft');
    throw err;
  }
  return { state: { state: 'ok' }, out: bodyOutput(input.bodyId, solidOf(f.id, r, [input.tracked]), ctx) };
}
