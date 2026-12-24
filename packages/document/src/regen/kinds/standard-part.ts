// Builds a screw, nut, washer or ball bearing at its places. Threads are not drawn: a shaft and the hole of a nut have the full
// diameter of the thread, which is what other parts have to leave room for.
import type { ProfileCurve, V2, V3 } from '../../contracts/kernel';
import { BALL_BEARINGS, METRIC_SETS, standardSizes } from '../../data/standard-parts';
import { ANGLE, LENGTH } from '../../expr';
import type { StandardPartFeature } from '../../schema/types';
import { applyCreation, booleanStep, fail, positive, scalar, solidOf, type EvalContext, type Outcome, type Solid } from '../features';

const NORMAL: Readonly<Record<StandardPartFeature['facing'], V3>> = { X: [1, 0, 0], '-X': [-1, 0, 0], Y: [0, 1, 0], '-Y': [0, -1, 0], Z: [0, 0, 1], '-Z': [0, 0, -1] };

function outline(role: string, points: readonly V2[]): ProfileCurve[] {
  return points.map((p, i) => ({ kind: 'line', label: `lat:${role}${i + 1}`, start: p, end: points[(i + 1) % points.length]! }));
}

/** A regular hexagon by its width across the flats. Not turned, a corner lies on the x axis, as polygon(...) draws it. */
function hexagon(role: string, across: number, turn: number): ProfileCurve[] {
  const r = across / Math.sqrt(3);
  return outline(role, Array.from({ length: 6 }, (_, k): V2 => [r * Math.cos(turn + (k * Math.PI) / 3), r * Math.sin(turn + (k * Math.PI) / 3)]));
}

export async function evalStandardPart(f: StandardPartFeature, ctx: EvalContext): Promise<Outcome> {
  const turn = f.turn ? scalar(f.turn, ANGLE, ctx.values) : 0;
  const normal = NORMAL[f.facing];
  // The x axis of a sketch on XY, XZ or YZ, so a pocket drawn there and a nut in it turn alike.
  const xDir: V3 = normal[0] !== 0 ? [0, 1, 0] : [1, 0, 0];
  const set = METRIC_SETS[f.size];
  const bearing = f.part === 'bearing' ? BALL_BEARINGS[f.size] : undefined;
  if (f.part === 'bearing' ? !bearing : !set) throw fail('BAD_SIZE', `there is no ${f.part} '${f.size}' here. There are: ${standardSizes(f.part).join(', ')}.`);
  const length = f.part === 'screw' ? positive(f.length!, LENGTH, ctx.values, 'length') : 0;

  /** One of them, at a place. */
  const make = async (origin: V3): Promise<Solid> => {
    /** Points are (along the part, away from its middle line). */
    const round = async (role: string, points: readonly V2[]): Promise<Solid> =>
      solidOf(f.id, await ctx.kernel({ op: 'revolve', frame: { origin, xDir: normal, normal: xDir }, region: { outer: outline(role, points), holes: [] }, axisOrigin: origin, axisDir: normal, angle: 2 * Math.PI }, []), []);
    const six = async (role: string, across: number, from: number, to: number): Promise<Solid> =>
      solidOf(f.id, await ctx.kernel({ op: 'extrude', frame: { origin, xDir, normal }, region: { outer: hexagon(role, across, turn), holes: [] }, from, to }, []), []);
    if (bearing) {
      const [a, b, w] = [bearing.bore / 2, bearing.outside / 2, bearing.width];
      const ring = (b - a) / 4;
      const dip = Math.min(0.5, w / 8);
      return round('ring', [[0, a], [0, a + ring], [dip, a + ring], [dip, b - ring], [0, b - ring], [0, b], [w, b], [w, b - ring], [w - dip, b - ring], [w - dip, a + ring], [w, a + ring], [w, a]]);
    }
    const r = set!.d / 2;
    if (f.part === 'washer') return round('ring', [[0, set!.washer.bore / 2], [0, set!.washer.across / 2], [set!.washer.high, set!.washer.across / 2], [set!.washer.high, set!.washer.bore / 2]]);
    if (f.part === 'nut') {
      const { across, high } = set!.nut;
      return booleanStep(ctx, f.id, 'cut', await six('flat', across, 0, high), await round('bore', [[-1, 0], [-1, r], [high + 1, r], [high + 1, 0]]));
    }
    if (f.head === 'hex') {
      const { across, high } = set!.hex;
      return booleanStep(ctx, f.id, 'fuse', await six('head', across, 0, high), await round('shaft', [[-length, 0], [-length, r], [high / 2, r], [high / 2, 0]]));
    }
    if (f.head === 'countersunk') {
      const { across, high, key } = set!.countersunk;
      if (length <= high) throw fail('BAD_SIZE', `a countersunk ${f.size} screw is measured over its head, which is ${high} mm high. It must be longer than that.`);
      const body = await round('shaft', [[-length, 0], [-length, r], [-high, r], [0, across / 2], [0, 0]]);
      return booleanStep(ctx, f.id, 'cut', body, await six('key', key, -high * 0.6, 1));
    }
    const { across, high, key } = set!.socket;
    const body = await round('shaft', [[-length, 0], [-length, r], [0, r], [0, across / 2], [high, across / 2], [high, 0]]);
    return booleanStep(ctx, f.id, 'cut', body, await six('key', key, high / 2, high + 1));
  };

  let all: Solid | undefined;
  for (const place of f.places) {
    const one = await make(place.map((x) => scalar(x, LENGTH, ctx.values)) as unknown as V3);
    all = all ? await booleanStep(ctx, f.id, 'fuse', all, one) : one;
  }
  if (!all) throw fail('NO_PLACE', `the ${f.part} has no place`);
  return { state: { state: 'ok' }, out: await applyCreation({ id: f.id, operation: 'newBody' }, all, ctx) };
}
