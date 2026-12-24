// Checks for tasks with many right answers: a holder for a thing on a photo. They ask whether the thing fits, is held and can be put
// in, not whether the part looks like one reference. All from the solid itself, so the same part always gets the same marks. Places
// are absolute: the request says where the wall, the desk or the thing is.

import { rounds, type Check, type Part } from './checks';
import type { Solid, V3 } from './solid';
import type { CheckGroup } from './types';

const n = (x: number): string => String(Number(x.toFixed(1)) + 0);

export type Finding = { readonly pass: boolean; readonly actual: string };

export function fit(id: string, label: string, expected: string, test: (s: Solid, p: Part) => Finding, more: { readonly weight?: number; readonly group?: CheckGroup } = {}): Check {
  return { id, group: more.group ?? 'shape', label, weight: more.weight ?? 2, run: ({ part }) => (part.solid ? { expected, ...test(part.solid, part) } : { pass: false, expected, actual: 'there is no solid' }) };
}

/** How far it is from a point to the first material in a direction, or null when there is none within `most`. */
export function reach(s: Solid, from: V3, dir: V3, most = 200, step = 0.1): number | null {
  const there = (d: number): boolean => s.has([from[0] + dir[0] * d, from[1] + dir[1] * d, from[2] + dir[2] * d]);
  for (let d = 0; d <= most; d += step) {
    if (!there(d)) continue;
    // The surface lies within the last step. Without this, a gap of 26.0 mm between two walls was measured as 26.2.
    let [free, hit] = [Math.max(0, d - step), d];
    for (let i = 0; i < 10; i++) {
      const middle = (free + hit) / 2;
      if (there(middle)) hit = middle;
      else free = middle;
    }
    return hit;
  }
  return null;
}

/** The share of these points that lie in material. */
export const share = (s: Solid, points: readonly V3[]): number => (points.length === 0 ? 0 : points.filter((p) => s.has(p)).length / points.length);

export const range = (from: number, to: number, count: number): number[] => Array.from({ length: count }, (_, i) => from + ((to - from) * i) / Math.max(1, count - 1));

/** Points all over a round bar along X with its middle line at (y, z). */
export const barAlongX = (y: number, z: number, radius: number, x: readonly [number, number]): V3[] =>
  range(x[0], x[1], 7).flatMap((a) => [0, 0.5, 1].flatMap((r) => range(0, 330, 12).map((t): V3 => [a, y + r * radius * Math.cos((t * Math.PI) / 180), z + r * radius * Math.sin((t * Math.PI) / 180)])));

/** Points all over a box. */
export const block = (min: V3, max: V3, count = 7): V3[] => range(min[0], max[0], count).flatMap((x) => range(min[1], max[1], count).flatMap((y) => range(min[2], max[2], count).map((z): V3 => [x, y, z])));

/** Screw holes along Y that a screwdriver reaches from the front (from -Y): how many there are. */
export function screwHoles(s: Solid, p: Part, diameter: readonly [number, number], head: number, isFree: (at: V3) => boolean = () => true): number {
  const seen = new Set<string>();
  for (const r of rounds(p)) {
    if (r.kind !== 'hole' || r.along !== 'Y' || r.diameter < diameter[0] || r.diameter > diameter[1]) continue;
    const [x, , z] = r.at;
    // The way of the screw head and the driver, from far in front to where the head comes to rest: the first material in its way. That
    // must be close to the wall. A countersink or counterbore lets the head go deeper, which is right too.
    const stops = range(0, 300, 6).map((t) => reach(s, [x + (head / 2) * Math.cos((t * Math.PI) / 180), s.min[1] - 5, z + (head / 2) * Math.sin((t * Math.PI) / 180)], [0, 1, 0], s.max[1] - s.min[1] + 10));
    const front = Math.min(...stops.map((d) => (d === null ? s.max[1] : s.min[1] - 5 + d)));
    if (front < s.max[1] - 15) continue;
    const way = range(s.min[1] - 40, front - 0.3, 24).flatMap((y) => [0, 60, 120, 180, 240, 300].map((t): V3 => [x + (head / 2) * Math.cos((t * Math.PI) / 180), y, z + (head / 2) * Math.sin((t * Math.PI) / 180)]));
    if (share(s, way) === 0 && isFree([x, 0, z]) && way.every(isFree)) seen.add(`${n(x)},${n(z)}`);
  }
  return seen.size;
}
