// Mirror of features and of bodies, about an origin plane, a reference plane or a flat face.
//
// The mirror plane is the plane's frame: its origin is a point on the plane and its normal is the plane's normal. The
// image of a point p is p - 2 ((p - O) . n) n (transforms.ts). An extrude's image is its sketch frame mirrored (the frame
// keeps its handedness, because the normal flips with the mirror), so a profile lands where its mirror image should.
// A body image is the kernel's transform operation. Joined, an image is cut or fused into the body. Not joined, it is a
// new body with the mirror's own id. Every face of an image carries the tag "#m", so its names do not collide with the
// original's, and a fillet on the image survives a size change.

import type { PatternFeature } from '@cad/language';
import { planeFrame } from './planes';
import { fail, outputOf, type EvalContext, type Outcome, refuseUnsewn } from './step-context';
import { bodyMissing } from './body-missing';
import { bodyInstance, instanceFailure, seedInstance, seedsOf, toolOf, type Tool } from './patterns';
import { matrix12, mirror, unit } from './transforms';
import { trackShape } from '../provenance/provenance';
import type { BodyState } from './types';

const WHERE = 'the mirror image';
const TAG = '#m';

export async function evalMirror(f: PatternFeature, ctx: EvalContext): Promise<Outcome> {
  if (f.spec.type !== 'mirror') throw fail('MIRROR_DISPATCH', `pattern "${f.name}" is not a mirror`);
  const spec = f.spec;
  if (f.target === undefined) throw fail('NO_TARGET', `mirror "${f.name}" needs the body it mirrors`);
  const input = ctx.bodyFor(f.target);
  if (!input) throw bodyMissing(ctx, f.id, f.target, `mirror "${f.name}" has no body to mirror: body ${f.target} is not available`);
  refuseUnsewn(input, `The mirror "${f.name}"`);

  const frame = planeFrame(spec.plane, ctx);
  const normal = unit(frame.normal);
  if (!normal) throw fail('MIRROR_PLANE', `mirror "${f.name}": its plane has no normal, so it is not a plane`);
  const tr = mirror(frame.origin, normal);
  const join = spec.join !== false;
  const seeds = seedsOf(f, ctx, true);

  try {
    if (seeds.length === 0) {
      if (join) {
        const joined = await bodyInstance(f, input, input, tr, TAG, WHERE, ctx);
        return { state: { state: 'ok' }, out: outputOf([joined]) };
      }
      // A mirrored body as a new body: the kernel's image keeps the input's face names, so the mirror's faces are
      // the same faces, on the other side.
      const moved = await ctx.kernel({ op: 'transform', matrix: matrix12(tr) }, [input.token]);
      const body: BodyState = {
        bodyId: f.id,
        token: moved.shape,
        sessionId: ctx.sessionId,
        tracked: trackShape(f.id, moved, [input.tracked]),
        bounds: moved.bounds, solids: moved.solids, volume: moved.volume,
      };
      return { state: { state: 'ok' }, out: outputOf([body]) };
    }

    if (join) {
      let acc: BodyState = input;
      for (const seed of seeds) acc = await seedInstance(f, seed, acc, tr, TAG, WHERE, ctx);
      return { state: { state: 'ok' }, out: outputOf([acc]) };
    }

    // The seeds' solids, mirrored and fused, make the new body. A hole only cuts a body, so it cannot make one.
    let tool: Tool | undefined;
    for (const seed of seeds) {
      if (seed.kind === 'hole') {
        throw fail('MIRROR_HOLE_NEW_BODY', `mirror "${f.name}" is not joined, so it would make a new body, and ${seed.name} is a hole. A hole only cuts a body: mirror it joined, or mirror the extrude it comes from.`);
      }
      const next = await toolOf(f, seed, tr, TAG, input.bounds, ctx);
      if (tool === undefined) {
        tool = next;
      } else {
        const fused = await ctx.kernel({ op: 'boolean', kind: 'fuse' }, [tool.token, next.token]);
        tool = { token: fused.shape, tracked: trackShape(f.id, fused, [tool.tracked, next.tracked]), bounds: fused.bounds, solids: fused.solids, volume: fused.volume };
      }
    }
    if (tool === undefined) throw fail('NO_PROFILE', `mirror "${f.name}" has nothing to mirror`);
    const body: BodyState = { bodyId: f.id, token: tool.token, sessionId: ctx.sessionId, tracked: tool.tracked, bounds: tool.bounds, solids: tool.solids, volume: tool.volume };
    return { state: { state: 'ok' }, out: outputOf([body]) };
  } catch (err) {
    throw instanceFailure(f, WHERE, err);
  }
}
