// Builds a cable, a circle swept along its route, and the room for it in another part.
import { type CableFeature, type ChannelFeature, LENGTH, type PlaneFrame, type V2, type V3 } from '@cad/language';
import type { ProfileCurve, ProfileRegion, SweepSegmentSpec } from '../../contracts/kernel';
import { cableRoute, EASY_BEND, type CableRoute } from '../cable-route';
import { applyCreation, booleanStep, sweepRegions, type Solid } from '../solids';
import { fail, positive, scalar, type EvalContext, type Outcome } from '../step-context';
import { sweepableRegion } from './sweep';

const n = (x: number): string => String(Number(x.toFixed(2)));

/** The way a cable step takes, and how thick it is. What is wrong with it is said in words. */
export function routeOf(f: CableFeature, ctx: EvalContext): { readonly route: CableRoute; readonly across: number; readonly bend: number } {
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
  return { route, across, bend };
}

/** Any direction across `d`, of length 1. */
function across(d: V3): V3 {
  const least = [0, 1, 2].reduce((a, k) => (Math.abs(d[k]!) < Math.abs(d[a]!) ? k : a), 0);
  const side = [0, 1, 2].map((k) => (k === least ? 1 : 0) - d[least]! * d[k]!);
  const long = Math.hypot(...side);
  return side.map((x) => x / long) as unknown as V3;
}

/** The outline of a round cable, as it is swept. */
const roundOf = (r: number): ProfileRegion => sweepableRegion({ outer: [{ kind: 'circle', label: 'lat:round', center: [0, 0], radius: r }], holes: [] });

export async function evalCable(f: CableFeature, ctx: EvalContext): Promise<Outcome> {
  const { route, across: thick } = routeOf(f, ctx);
  const solid = await sweepRegions(f.id, [roundOf(thick / 2)], ctx, (r) => ({
    op: 'sweep', frame: { origin: route.start, xDir: across(route.dir), normal: route.dir }, region: r, path: { kind: 'chain', start: route.start, segments: route.segments }, orientation: 'follow', corner: 'mitre',
  }));
  return { state: { state: 'ok' }, out: await applyCreation({ id: f.id, operation: 'newBody' }, solid, ctx) };
}

/** Play round a cable when none is given (mm): it is laid in by hand, and a printed groove comes out a little narrow. */
export const CABLE_PLAY = 0.3;

const DIRS: Readonly<Record<NonNullable<ChannelFeature['open']>, V3>> = { X: [1, 0, 0], '-X': [-1, 0, 0], Y: [0, 1, 0], '-Y': [0, -1, 0], Z: [0, 0, 1], '-Z': [0, 0, -1] };
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** The outline, seen from the side, of what lies over a piece of cable that climbs or falls. Nothing for one that runs straight up. */
function overOf(leg: CableRoute['legs'][number], seg: SweepSegmentSpec, open: V3, bend: number, name: string, topAt: (p: V3) => number): { readonly region: ProfileRegion; readonly frame: PlaneFrame } | undefined {
  if (seg.kind === 'spline') return undefined;
  const run = seg.to.map((x, k) => x - leg.from[k]!) as unknown as V3;
  const up = dot(run, open);
  const level = run.map((x, k) => x - up * open[k]!) as unknown as V3;
  const long = Math.hypot(...level);
  const top = topAt(leg.from);
  if (long < 1e-6 || top <= Math.max(0, up)) return undefined;
  const h = level.map((x) => x / long) as unknown as V3;
  const to: V2 = [long, up];
  const normal = cross(h, open);
  const ends: ProfileCurve[] = [
    { kind: 'line', label: `${name}end`, start: to, end: [long, top] },
    { kind: 'line', label: `${name}top`, start: [long, top], end: [0, top] },
    { kind: 'line', label: `${name}start`, start: [0, top], end: [0, 0] },
  ];
  if (seg.kind === 'line') return { frame: { origin: leg.from, xDir: h, normal }, region: { outer: [{ kind: 'line', label: `${name}low`, start: [0, 0], end: to }, ...ends], holes: [] } };
  const about = cross(leg.dir, leg.end);
  // A bend that also turns sideways has no flat side view.
  if (Math.abs(dot(about, open)) > 1e-6 * Math.hypot(...about)) return undefined;
  const turn = Math.sign(dot(about, normal));
  const d: V2 = [dot(leg.dir, h), dot(leg.dir, open)];
  const center: V2 = [-d[1] * turn * bend, d[0] * turn * bend];
  return {
    frame: { origin: leg.from, xDir: h, normal },
    region: { outer: [{ kind: 'arc', label: `${name}low`, center, radius: bend, startAngle: Math.atan2(-center[1], -center[0]), sweep: turn * Math.acos(Math.min(1, Math.max(-1, dot(leg.dir, leg.end)))) }, ...ends], holes: [] },
  };
}

/** Room for a cable in a body: a round hole along it, or a groove that is open on one side, where the cable lies flat to that side. */
export async function evalChannel(f: ChannelFeature, ctx: EvalContext): Promise<Outcome> {
  const cable = ctx.features.get(f.cable.featureId);
  if (cable?.kind !== 'cable') throw fail('NOT_A_CABLE', `the channel "${f.name}" follows a cable, and that is not in the model any more.`);
  const { route, across: thick, bend } = routeOf(cable, ctx);
  const play = f.play ? scalar(f.play, LENGTH, ctx.values) : CABLE_PLAY;
  if (play < 0) throw fail('BAD_SIZE', 'the play of a channel cannot be less than zero.');
  const r = thick / 2 + play;
  if (r >= bend && route.segments.some((s) => s.kind === 'arc')) throw fail('BEND_TOO_TIGHT', `the channel is ${n(2 * r)} mm wide, and the cable bends with a radius of ${n(bend)} mm: the channel would run into itself. Give less play, or the cable a wider bend.`);
  const open = f.open ? DIRS[f.open] : undefined;
  const bounds = ctx.bodyFor(f.target)?.bounds;
  let all: Solid | undefined;
  for (const [i, leg] of route.legs.entries()) {
    const flat = open !== undefined && Math.abs(dot(leg.dir, open)) < 1e-6 && Math.abs(dot(leg.end, open)) < 1e-6;
    // Up to just past the body on the open side.
    const top = flat && bounds ? [0, 1, 2].reduce((n, k) => n + open[k]! * ((open[k]! > 0 ? bounds.max : bounds.min)[k]! - leg.from[k]!), 0) + 1 : 0;
    const groove = flat && top > r;
    const name = `lat:c${i}_`;
    const region: ProfileRegion = groove
      ? { outer: [
        { kind: 'arc', label: `${name}floor`, center: [0, 0], radius: r, startAngle: Math.PI, sweep: Math.PI },
        { kind: 'line', label: `${name}right`, start: [r, 0], end: [r, top] },
        { kind: 'line', label: `${name}open`, start: [r, top], end: [-r, top] },
        { kind: 'line', label: `${name}left`, start: [-r, top], end: [-r, 0] },
      ], holes: [] }
      : roundOf(r);
    // The seam of a round piece lies where what is over it begins.
    const level = open ? cross(open, leg.dir) : undefined;
    const wide = level ? Math.hypot(...level) : 0;
    const frame = { origin: leg.from, xDir: level && wide > 1e-6 ? (level.map((x) => x / wide) as unknown as V3) : across(leg.dir), normal: leg.dir };
    const about = cross(leg.dir, leg.end);
    const sine = Math.hypot(...about);
    const axis = about.map((x) => x / sine) as unknown as V3;
    const inward = cross(axis, leg.dir);
    const seg = route.segments[i]!;
    // A groove is higher than its bend is wide, so a bend is turned about its own middle and not swept.
    const piece = await sweepRegions(f.id, [region], ctx, (x) => (seg.kind === 'line'
      ? { op: 'extrude', frame, region: x, from: 0, to: Math.hypot(...seg.to.map((q, k) => q - leg.from[k]!)) }
      : { op: 'revolve', frame, region: x, axisOrigin: leg.from.map((q, k) => q + inward[k]! * bend) as unknown as V3, axisDir: axis, angle: Math.acos(Math.min(1, Math.max(-1, dot(leg.dir, leg.end)))) }));
    all = all ? await booleanStep(ctx, f.id, 'fuse', all, piece) : piece;
    if (!open || groove || !bounds) continue;
    // Where the cable climbs, all that is over it goes too, so that it can still be laid in.
    const over = overOf(leg, seg, open, bend, `${name}over_`, (p) => [0, 1, 2].reduce((m, k) => m + open[k]! * ((open[k]! > 0 ? bounds.max : bounds.min)[k]! - p[k]!), 0) + 1);
    if (over) all = await booleanStep(ctx, f.id, 'fuse', all, await sweepRegions(f.id, [over.region], ctx, (x) => ({ op: 'extrude', frame: over.frame, region: x, from: -r, to: r })));
  }
  return { state: { state: 'ok' }, out: await applyCreation({ id: f.id, operation: 'cut', target: f.target }, all!, ctx) };
}
