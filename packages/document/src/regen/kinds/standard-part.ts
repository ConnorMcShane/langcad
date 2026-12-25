// Builds a screw, nut, washer, ball bearing, motor or threaded insert at its places. Threads are not drawn: a shaft and the hole of a nut have the full
// diameter of the thread, which is what other parts have to leave room for.
import { ANGLE, BALL_BEARINGS, type Cut, LENGTH, type Lump, METRIC_SETS, MOTORS, PART_LIBRARY, type StandardPartFeature, standardSizes, THREADED_INSERTS, type V2, type V3 } from '@cad/language';
import type { ProfileCurve } from '../../contracts/kernel';
import { sha256HexBytes } from '../../core/sha256';
import { seatsOn } from '../seats';
import { applyCreation, booleanStep, joinAll, solidOf, type Solid } from '../solids';
import { matrix12, translation } from '../transforms';
import { fail, positive, scalar, type EvalContext, type Outcome } from '../step-context';

const NORMAL: Readonly<Record<StandardPartFeature['facing'], V3>> = { X: [1, 0, 0], '-X': [-1, 0, 0], Y: [0, 1, 0], '-Y': [0, -1, 0], Z: [0, 0, 1], '-Z': [0, 0, -1] };

function outline(role: string, points: readonly V2[]): ProfileCurve[] {
  return points.map((p, i) => ({ kind: 'line', label: `lat:${role}${i + 1}`, start: p, end: points[(i + 1) % points.length]! }));
}

/** A regular hexagon by its width across the flats. Not turned, a corner lies on the x axis, as polygon(...) draws it. */
function hexagon(role: string, across: number, turn: number): ProfileCurve[] {
  const r = across / Math.sqrt(3);
  return outline(role, Array.from({ length: 6 }, (_, k): V2 => [r * Math.cos(turn + (k * Math.PI) / 3), r * Math.sin(turn + (k * Math.PI) / 3)]));
}

/** A quarter round, without its last point on the axis: (along, away), both from 0 to 1. */
const DOME: readonly V2[] = Array.from({ length: 6 }, (_, i): V2 => [Math.sin((i * Math.PI) / 12), Math.cos((i * Math.PI) / 12)]);

/** The stored shape of a part of the user's own. It was turned when it was saved: it sits at z = 0 and looks towards +z. */
async function ownShape(f: StandardPartFeature, file: { readonly sha256: string }, ctx: EvalContext): Promise<Solid> {
  const bytes = await ctx.blobs(file.sha256);
  if (bytes === undefined) throw fail('BLOB_MISSING', `The shape of '${f.size}' is not in this browser. Open the project from its saved file, which has it, or save the part to your library again.`);
  if (sha256HexBytes(bytes) !== file.sha256) throw fail('BLOB_MISMATCH', `The stored shape of '${f.size}' is not the one that this program names. Insert the part again from the library.`);
  return solidOf(f.id, await ctx.kernel({ op: 'import', format: 'step', units: 'mm', bytes }, []), []);
}

export async function evalStandardPart(f: StandardPartFeature, ctx: EvalContext): Promise<Outcome> {
  const turn = f.turn ? scalar(f.turn, ANGLE, ctx.values) : 0;
  const sketch = f.on ? ctx.upstream(f.on.sketchId)?.sketch : undefined;
  if (f.on && !sketch) throw fail('PROFILE_UNAVAILABLE', `the sketch ${f.on.sketchId} that says where the ${f.part} sits is not available`);
  const seats = f.on && sketch ? seatsOn(f.on, sketch, (id) => { throw fail('NO_PLACE', `the ${f.part} sits at ${id}, which is not a point of sketch ${f.on!.sketchId}`); }) : undefined;
  const normal = seats?.normal ?? NORMAL[f.facing];
  // The x axis of a sketch on XY, XZ or YZ, so a pocket drawn there and a nut in it turn alike.
  const xDir: V3 = seats?.xDir ?? (normal[0] !== 0 ? [0, 1, 0] : [1, 0, 0]);
  const set = METRIC_SETS[f.size];
  const bearing = f.part === 'bearing' ? BALL_BEARINGS[f.size] : undefined;
  const motor = f.part === 'motor' ? MOTORS[f.size] : undefined;
  const insert = f.part === 'insert' ? THREADED_INSERTS[f.size] : undefined;
  const bought = f.part === 'part' && !f.file ? PART_LIBRARY[f.size] : undefined;
  const own = f.file ? await ownShape(f, f.file, ctx) : undefined;
  if (own ? false : f.part === 'part' ? !bought : f.part === 'motor' ? !motor : f.part === 'bearing' ? !bearing : f.part === 'insert' ? !insert : !set) throw fail('BAD_SIZE', `there is no ${f.part} '${f.size}' here. ${f.part === 'part' ? 'Search the library for its name.' : `There are: ${standardSizes(f.part).join(', ')}.`}`);
  const length = f.length ? positive(f.length, LENGTH, ctx.values, 'length') : (motor?.length ?? 0);
  if (motor?.length !== undefined && length < 10) throw fail('BAD_SIZE', `a ${motor.label} is at least 10 mm long`);

  /** One of them, at a place. */
  const make = async (origin: V3): Promise<Solid> => {
    /** Points are (along the part, away from its middle line). */
    const round = async (role: string, points: readonly V2[]): Promise<Solid> =>
      solidOf(f.id, await ctx.kernel({ op: 'revolve', frame: { origin, xDir: normal, normal: xDir }, region: { outer: outline(role, points), holes: [] }, axisOrigin: origin, axisDir: normal, angle: 2 * Math.PI }, []), []);
    const six = async (role: string, across: number, from: number, to: number): Promise<Solid> =>
      solidOf(f.id, await ctx.kernel({ op: 'extrude', frame: { origin, xDir, normal }, region: { outer: hexagon(role, across, turn), holes: [] }, from, to }, []), []);
    const yDir: V3 = [normal[1] * xDir[2] - normal[2] * xDir[1], normal[2] * xDir[0] - normal[0] * xDir[2], normal[0] * xDir[1] - normal[1] * xDir[0]];
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    if (own) {
      const matrix = [0, 1, 2].flatMap((k) => [c * xDir[k]! + s * yDir[k]!, c * yDir[k]! - s * xDir[k]!, normal[k]!, origin[k]!]);
      return solidOf(f.id, await ctx.kernel({ op: 'transform', matrix }, [own.token]), [own.tracked]);
    }
    if (motor || bought) {
      const turned = ([x, y]: V2): V2 => [x * c - y * s, x * s + y * c];
      const block = async (role: string, points: readonly V2[], from: number, to: number): Promise<Solid> =>
        solidOf(f.id, await ctx.kernel({ op: 'extrude', frame: { origin, xDir, normal }, region: { outer: outline(role, points.map(turned)), holes: [] }, from, to }, []), []);
      const cylinder = async (role: string, across: number, at: V2, from: number, to: number, dome = false, top = across): Promise<Solid> => {
        const [u, v] = turned(at);
        const o = origin.map((x, k) => x + u * xDir[k]! + v * yDir[k]!) as unknown as V3;
        return solidOf(f.id, await ctx.kernel({ op: 'revolve', frame: { origin: o, xDir: normal, normal: xDir }, region: { outer: outline(role, [[from, 0], [from, across / 2], ...(dome ? DOME.map(([u, v]): V2 => [to - (across / 2) * (1 - u), (across / 2) * v]) : [[to, top / 2] as const]), [to, 0]]), holes: [] }, axisOrigin: o, axisDir: normal, angle: 2 * Math.PI }, []), []);
      };
      /** One piece, of a part or of what is cut out of it. */
      const piece = async (role: string, p: Lump | Cut): Promise<Solid> => {
        const [x, y] = p.at ?? [0, 0];
        if ('round' in p) return cylinder(role, p.round, [x, y], p.from, p.to, 'dome' in p && p.dome, p.top);
        const [a, b, k] = [p.box[0] / 2, p.box[1] / 2, p.corner ?? 0];
        if (p.lying) {
          const way: V2 = p.lying === 'x' ? [1, 0] : [0, 1];
          const long = p.lying === 'x' ? a : b;
          const [u, v] = turned([x - way[0] * long, y - way[1] * long]);
          const o = origin.map((q, i) => q + u * xDir[i]! + v * yDir[i]! + ((p.from + p.to) / 2) * normal[i]!) as unknown as V3;
          const [du, dv] = turned(way);
          const axis = xDir.map((q, i) => du * q + dv * yDir[i]!) as unknown as V3;
          const r = (p.to - p.from) / 2;
          return solidOf(f.id, await ctx.kernel({ op: 'revolve', frame: { origin: o, xDir: axis, normal }, region: { outer: outline(role, [[0, 0], [0, r], [2 * long, r], [2 * long, 0]]), holes: [] }, axisOrigin: o, axisDir: axis, angle: 2 * Math.PI }, []), []);
        }
        const corners: V2[] = p.hex ? [[a, 0], [a / 2, b], [-a / 2, b], [-a, 0], [-a / 2, -b], [a / 2, -b]]
          : k > 0 ? [[a, b - k], [a - k, b], [k - a, b], [-a, b - k], [-a, k - b], [k - a, -b], [a - k, -b], [a, k - b]] : [[a, b], [-a, b], [-a, -b], [a, -b]];
        return block(role, corners.map(([u, v]): V2 => [u + x, v + y]), p.from, p.to);
      };
      let body: Solid | undefined;
      const add = async (x: Solid): Promise<void> => { body = body ? await booleanStep(ctx, f.id, 'fuse', body, x) : x; };
      const lumps: readonly Lump[] = bought?.solids ?? motor!.solids.map((p) => ({ ...p, from: p.from === 'back' ? -length : p.from }));
      for (const [i, p] of lumps.entries()) await add(await piece(`part${i}_`, p));
      for (const [i, c] of (bought?.cuts ?? []).entries()) body = await booleanStep(ctx, f.id, 'cut', body!, await piece(`${'round' in c ? 'hole' : 'cut'}${i}_`, c));
      if (!motor) return body!;
      await add(await cylinder('shaft', motor.shaft.across, [0, 0], -1, motor.shaft.high));
      // A hole without a depth goes through the flange, which is thinner than this on every motor here.
      for (const [i, at] of motor.holes.at.entries()) body = await booleanStep(ctx, f.id, 'cut', body!, await cylinder(`hole${i}_`, motor.holes.across, at, -(motor.holes.deep ?? 6), 6));
      return body!;
    }
    if (bearing) {
      const [a, b, w] = [bearing.bore / 2, bearing.outside / 2, bearing.width];
      const ring = (b - a) / 4;
      const dip = Math.min(0.5, w / 8);
      if (bearing.flange) {
        // It lies as a screw does: the flange rests on the face at 0, and the rest is in the hole.
        const [rim, up] = [bearing.flange.across / 2, bearing.flange.high];
        const end = up - w;
        return round('ring', [[end, a], [end, a + ring], [end + dip, a + ring], [end + dip, b - ring], [end, b - ring], [end, b], [0, b], [0, rim], [up, rim], [up, b - ring], [up - dip, b - ring], [up - dip, a + ring], [up, a + ring], [up, a]]);
      }
      return round('ring', [[0, a], [0, a + ring], [dip, a + ring], [dip, b - ring], [0, b - ring], [0, b], [w, b], [w, b - ring], [w - dip, b - ring], [w - dip, a + ring], [w, a + ring], [w, a]]);
    }
    if (insert) {
      const [a, b, l] = [insert.d / 2, insert.outside / 2, insert.length];
      // The groove between its two knurled bands is what the plastic flows into.
      const [from, to, dip] = [-l * 0.6, -l * 0.4, Math.min(0.3, (b - a) / 3)];
      return round('ring', [[-l, a], [-l, b], [from, b], [from, b - dip], [to, b - dip], [to, b], [0, b], [0, a]]);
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

  // Every copy stands the same way, so only the first is built. The others are that one, moved.
  const places = seats?.places ?? f.places.map((p) => p.map((x) => scalar(x, LENGTH, ctx.values)) as unknown as V3);
  const [first] = places;
  if (!first) throw fail('NO_PLACE', `the ${f.part} has no place`);
  const one = await make(first);
  const copies: Solid[] = [one];
  for (const place of places.slice(1)) {
    const by = translation([place[0] - first[0], place[1] - first[1], place[2] - first[2]]);
    copies.push(solidOf(f.id, await ctx.kernel({ op: 'transform', matrix: matrix12(by) }, [one.token]), [one.tracked]));
  }
  const all = (await joinAll(ctx, f.id, copies))!;
  return { state: { state: 'ok' }, out: await applyCreation({ id: f.id, operation: 'newBody' }, all, ctx) };
}
