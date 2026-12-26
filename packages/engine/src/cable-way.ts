// Where a cable runs: places along its middle, close enough together to bend it or to look at what is round it.

import { cableRoute, EASY_BEND, type CableFeature } from '@cad/document';
import type { V3 } from './solid';

/** Straight pieces are cut this fine (mm). */
const STEP = 2;

const less = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export function placesAlong(f: CableFeature, value: (expr: string) => number | undefined): { readonly way: V3[]; readonly across: number; readonly long: number } | undefined {
  const across = value(f.diameter.expr);
  const bend = f.bend ? value(f.bend.expr) : across === undefined ? undefined : across * EASY_BEND;
  const places = f.route.map((p) => p.map((x) => value(x.expr)));
  if (across === undefined || bend === undefined || places.flat().some((x) => x === undefined)) return undefined;
  const route = cableRoute(places as unknown as V3[], bend);
  if ('kind' in route) return undefined;
  const way: V3[] = [route.start];
  for (const [i, seg] of route.segments.entries()) {
    const { from, dir, end } = route.legs[i]!;
    const turn = Math.acos(Math.min(1, Math.max(-1, dot(dir, end))));
    const steps = Math.max(1, seg.kind === 'line' ? Math.ceil(Math.hypot(...less(seg.to, from)) / STEP) : Math.ceil(turn / 0.2));
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const inward = (a: number): number => (end[a]! - dir[a]! * Math.cos(turn)) / Math.sin(turn);
      way.push([0, 1, 2].map((a) => (seg.kind === 'line' ? from[a]! + (seg.to[a]! - from[a]!) * t : from[a]! + bend * (Math.sin(turn * t) * dir[a]! + (1 - Math.cos(turn * t)) * inward(a)))) as unknown as V3);
    }
  }
  return { way, across, long: route.length };
}
