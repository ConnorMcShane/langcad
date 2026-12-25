// Split (P7-00 kind `split`; built in P7-01). The body is cut by a plane into two sides. Each side is the body intersected with a
// half-space box, sized from the body's bounds, so every side of the body is inside its box. The side the plane's normal points
// away from keeps the target's id unless `flip`; the other side takes the feature's id. `keep: 'one'` keeps only the target's
// side. Faces that stay keep their names (ADR-012, through the boolean's history). The new cut faces come from the box caps, so
// they are named by this feature.
import { type Id, type PlaneFrame, type SplitFeature, type V2, type V3, yDirOf } from '@cad/language';
import { isKernelFailure, type ProfileCurve, type ProfileRegion } from '../../contracts/kernel';
import { booleanStep, solidOf, type Solid } from '../solids';
import { fail, outputOf, refuseUnsewn, type EvalContext, type Outcome } from '../step-context';
import { planeSpotOf } from '../plane-spot';
import { bodyMissing, nameOf } from '../body-missing';
import { unit } from '../transforms';
import type { BodyState } from '../types';

/** Extra room, in mm, around the body when the half-space boxes are sized. */
const MARGIN_MM = 1;

const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** A unit vector perpendicular to `n`, used as the x direction of the box frame. */
function perpendicular(n: V3): V3 {
  const ax: V3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const c: V3 = [ax[1] * n[2] - ax[2] * n[1], ax[2] * n[0] - ax[0] * n[2], ax[0] * n[1] - ax[1] * n[0]];
  const u = unit(c);
  if (!u) throw fail('SPLIT_PLANE', 'the split plane has no direction');
  return u;
}

/** A square of side 2h, centred at (u0, v0) in plane-local coordinates: the lateral face of the box. */
function squareRegion(u0: number, v0: number, h: number): ProfileRegion {
  const p: V2[] = [
    [u0 - h, v0 - h],
    [u0 + h, v0 - h],
    [u0 + h, v0 + h],
    [u0 - h, v0 + h],
  ];
  const outer: ProfileCurve[] = p.map((a, i) => ({ kind: 'line', label: `split:${i + 1}`, start: a, end: p[(i + 1) % 4]! }));
  return { outer, holes: [] };
}

export async function evalSplit(f: SplitFeature, ctx: EvalContext): Promise<Outcome> {
  const owner = `split "${f.name}"`;
  const found = ctx.bodyFor(f.target);
  if (!found) throw bodyMissing(ctx, f.id, f.target, `${owner}: the body to split is not in the model any more (${f.target})`);
  // A mesh that does not close cannot be cut: the split is refused in words, as a join or cut is.
  const target = refuseUnsewn(found, `The split of "${f.name}"`);
  const targetName = nameOf(ctx, f.target);
  const spot = planeSpotOf(f.plane, ctx, owner, f.id);
  const n = spot.normal;
  const o = spot.origin;

  // The plane must cut the body: the bounds must reach both sides of it.
  const b = target.bounds;
  let lo = Infinity;
  let hi = -Infinity;
  for (const x of [b.min[0], b.max[0]]) {
    for (const y of [b.min[1], b.max[1]]) {
      for (const z of [b.min[2], b.max[2]]) {
        const d = dot([x - o[0], y - o[1], z - o[2]], n);
        lo = Math.min(lo, d);
        hi = Math.max(hi, d);
      }
    }
  }
  const c: V3 = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
  const r = Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) / 2;
  const eps = 1e-6 * Math.max(1, r);
  if (lo >= -eps || hi <= eps) {
    throw fail('SPLIT_MISSES', `${owner}: the plane does not cut ${targetName}: the body lies on one side of it. Move the plane, or pick another body. Nothing changed.`);
  }

  // Half-space boxes: a square around the body, long enough on each side of the plane to hold the whole body.
  const xDir = perpendicular(n);
  const frame: PlaneFrame = { origin: o, xDir, normal: n };
  const yDir = yDirOf(frame);
  const d = sub(c, o);
  const u0 = dot(d, xDir);
  const v0 = dot(d, yDir);
  const reach = Math.abs(dot(d, n)) + r + MARGIN_MM;
  const region = squareRegion(u0, v0, r + MARGIN_MM);

  const boxOf = async (side: 'behind' | 'into'): Promise<Solid> => {
    const from = side === 'behind' ? -reach : 0;
    const to = side === 'behind' ? 0 : reach;
    const r1 = await ctx.kernel({ op: 'extrude', frame, region, from, to }, []);
    return solidOf(f.id, r1, []);
  };

  // The side the normal points away from keeps the target's id, unless `flip` swaps the sides.
  const targetSide: 'behind' | 'into' = f.flip ? 'into' : 'behind';
  const otherSide: 'behind' | 'into' = targetSide === 'behind' ? 'into' : 'behind';

  const sideOf = async (side: 'behind' | 'into'): Promise<Solid> => {
    const box = await boxOf(side);
    try {
      return await booleanStep(ctx, f.id, 'intersect', target, box);
    } catch (err) {
      if (isKernelFailure(err) && /left no faces/.test(err.message)) {
        throw fail('SPLIT_EMPTY_SIDE', `${owner}: one side of the plane holds none of ${targetName}, so that side cannot be kept. Move the plane, or pick another body. Nothing changed.`);
      }
      throw err;
    }
  };

  const kept: { bodyId: Id; solid: Solid }[] = [{ bodyId: f.target, solid: await sideOf(targetSide) }];
  if (f.keep === 'both') kept.push({ bodyId: f.id, solid: await sideOf(otherSide) });

  const bodies: BodyState[] = kept.map(({ bodyId, solid }) => ({
    bodyId,
    token: solid.token,
    sessionId: ctx.sessionId,
    tracked: solid.tracked,
    bounds: solid.bounds,
    solids: solid.solids,
    volume: solid.volume,
  }));
  return { state: { state: 'ok' }, out: outputOf(bodies) };
}
