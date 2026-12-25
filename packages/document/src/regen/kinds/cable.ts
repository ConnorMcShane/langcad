// Builds a cable: a circle swept along its route.
import type { V3 } from '../../contracts/kernel';
import { LENGTH } from '../../expr';
import type { CableFeature } from '../../schema/types';
import { cableRoute, EASY_BEND } from '../cable-route';
import { applyCreation, fail, positive, scalar, sweepRegions, type EvalContext, type Outcome } from '../features';
import { sweepableRegion } from './sweep';

const n = (x: number): string => String(Number(x.toFixed(2)));

export async function evalCable(f: CableFeature, ctx: EvalContext): Promise<Outcome> {
  const across = positive(f.diameter, LENGTH, ctx.values, 'diameter');
  const bend = f.bend ? positive(f.bend, LENGTH, ctx.values, 'bend') : across * EASY_BEND;
  if (bend <= across / 2) throw fail('BEND_TOO_TIGHT', `a cable ${n(across)} mm thick cannot bend with a radius of ${n(bend)} mm: it would run into itself. The least is a little over ${n(across / 2)} mm, and most cables want ${n(across * EASY_BEND)} mm or more.`);
  const route = cableRoute(f.route.map((p) => p.map((x) => scalar(x, LENGTH, ctx.values)) as unknown as V3), bend);
  if ('kind' in route) {
    const name = (i: number): string => (i === 0 ? 'from' : i === f.route.length - 1 ? 'to' : `via ${i}`);
    if (route.kind === 'same') throw fail('SAME_PLACE', `the cable has '${name(route.at)}' and '${name(route.at + 1)}' at the same place. Leave one out.`);
    if (route.kind === 'back') throw fail('BEND_TOO_TIGHT', `the cable turns straight back at '${name(route.at)}'. Give it two places there, side by side, at least ${n(2 * bend)} mm apart.`);
    throw fail('BEND_TOO_TIGHT', `between '${name(route.at)}' and '${name(route.at + 1)}' there is ${n(route.has)} mm, and bends with a radius of ${n(bend)} mm need ${n(route.needs)} mm there. Move these places apart, leave one out, or give a smaller bend.`);
  }
  // Any direction across the start will do for the circle.
  const d = route.dir;
  const least = [0, 1, 2].reduce((a, k) => (Math.abs(d[k]!) < Math.abs(d[a]!) ? k : a), 0);
  const side = [0, 1, 2].map((k) => (k === least ? 1 : 0) - d[least]! * d[k]!);
  const long = Math.hypot(...side);
  const xDir = side.map((x) => x / long) as unknown as V3;
  const region = sweepableRegion({ outer: [{ kind: 'circle', label: 'lat:round', center: [0, 0], radius: across / 2 }], holes: [] });
  const solid = await sweepRegions(f.id, [region], ctx, (r) => ({
    op: 'sweep', frame: { origin: route.start, xDir, normal: d }, region: r, path: { kind: 'chain', start: route.start, segments: route.segments }, orientation: 'follow', corner: 'mitre',
  }));
  return { state: { state: 'ok' }, out: await applyCreation({ id: f.id, operation: 'newBody' }, solid, ctx) };
}
