// The way a cable takes: straight from place to place, with a round bend at each place between. Its length follows exactly.
import type { V3 } from '@cad/language';
import type { SweepSegmentSpec } from '../contracts/kernel';

export interface CableRoute {
  readonly start: V3;
  /** The way it sets off, of length 1. */
  readonly dir: V3;
  readonly segments: readonly SweepSegmentSpec[];
  /** For each segment: where it starts, the way it goes there, and the way it goes at its end. */
  readonly legs: readonly { readonly from: V3; readonly dir: V3; readonly end: V3 }[];
  readonly length: number;
}

export type RouteProblem =
  /** Places `at` and `at + 1` are the same. */
  | { readonly kind: 'same'; readonly at: number }
  /** It turns straight back at place `at`. */
  | { readonly kind: 'back'; readonly at: number }
  /** Between places `at` and `at + 1` the bends need `needs` and there is `has`. */
  | { readonly kind: 'tight'; readonly at: number; readonly needs: number; readonly has: number };

/** A bend is this many times the diameter when none is given: the middle line of a soft wire in a small case. */
export const EASY_BEND = 3;

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const along = (p: V3, d: V3, t: number): V3 => [p[0] + d[0] * t, p[1] + d[1] * t, p[2] + d[2] * t];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V3): V3 => along([0, 0, 0], a, 1 / Math.hypot(...a));

/** `bend` is the radius of the middle line in a bend. */
export function cableRoute(places: readonly V3[], bend: number): CableRoute | RouteProblem {
  const gaps = places.slice(1).map((p, i) => Math.hypot(...sub(p, places[i]!)));
  const same = gaps.findIndex((g) => g < 1e-6);
  if (same >= 0) return { kind: 'same', at: same };
  const dirs = places.slice(1).map((p, i) => unit(sub(p, places[i]!)));
  // The turn at each place between, and how much of the straight parts beside it the bend takes.
  const turns = places.map((_, i) => (i === 0 || i === places.length - 1 ? 0 : Math.acos(Math.min(1, Math.max(-1, dot(dirs[i - 1]!, dirs[i]!))))));
  const back = turns.findIndex((t) => t > Math.PI - 1e-3);
  if (back >= 0) return { kind: 'back', at: back };
  const takes = turns.map((t) => (t < 1e-4 ? 0 : bend * Math.tan(t / 2)));
  for (const [i, has] of gaps.entries()) {
    const needs = takes[i]! + takes[i + 1]!;
    if (needs > has + 1e-6) return { kind: 'tight', at: i, needs, has };
  }
  const segments: SweepSegmentSpec[] = [];
  const legs: CableRoute['legs'][number][] = [];
  let at = places[0]!;
  let length = 0;
  for (const [i, has] of gaps.entries()) {
    const straight = has - takes[i]! - takes[i + 1]!;
    if (straight > 1e-6) {
      const to = along(places[i + 1]!, dirs[i]!, -takes[i + 1]!);
      segments.push({ kind: 'line', to, label: `run${i + 1}` });
      legs.push({ from: at, dir: dirs[i]!, end: dirs[i]! });
      at = to;
      length += straight;
    }
    if (takes[i + 1]! === 0) continue;
    const turn = turns[i + 1]!;
    const inward = unit(sub(dirs[i + 1]!, dirs[i]!));
    const middle = along(places[i + 1]!, inward, bend / Math.cos(turn / 2) - bend);
    const to = along(places[i + 1]!, dirs[i + 1]!, takes[i + 1]!);
    segments.push({ kind: 'arc', via: middle, to, label: `bend${i + 1}` });
    legs.push({ from: at, dir: dirs[i]!, end: dirs[i + 1]! });
    at = to;
    length += bend * turn;
  }
  return { start: places[0]!, dir: dirs[0]!, segments, legs, length };
}
