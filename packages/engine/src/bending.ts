// Cables on parts that move (ADR-050). Each end of a cable goes with the part it is joined to, and the cable gives way in between. It is
// how a wire could lie, for the picture and for its length; it is no simulation of one.

import { cableRoute, EASY_BEND, type CableFeature, type ModelDocument, type RegenResult } from '@cad/document';
import { valueIn } from './parts';
import type { V3 } from './solid';

/** A cable, as places along its middle. */
export interface CableWay {
  readonly body: string;
  readonly across: number;
  readonly long: number;
  /** The parts its ends are joined to. Not given: nothing is there, so that end stays. */
  readonly from?: string;
  readonly to?: string;
  readonly way: readonly V3[];
  /** For each place, how much it goes along with the end `to`: 0 at the start, 1 at the end. */
  readonly share: readonly number[];
}

/** An end this near to a part is at that part (mm). */
const CLOSE = 1.5;
/** At least this much of a cable gives way. Less looks like a break. */
const SOFT = 0.3;
/** Straight pieces are cut this fine, to bend (mm). */
const STEP = 2;

interface Box { readonly min: V3; readonly max: V3 }
const inside = (p: V3, b: Box, room = 0): boolean => p.every((x, k) => x > b.min[k]! - room && x < b.max[k]! + room);
const less = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function placesAlong(f: CableFeature, value: (expr: string) => number | undefined): { readonly way: V3[]; readonly across: number; readonly long: number } | undefined {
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

/** The cables of a design and what they are joined to. `carrier` names the part that a part is fixed to in the end: they move as one. */
export function cableWays(doc: ModelDocument, result: Pick<RegenResult, 'bodies' | 'paramValues'>, carrier: (body: string) => string): CableWay[] {
  const cables = doc.features.filter((f): f is CableFeature => f.kind === 'cable' && result.bodies.has(f.id));
  if (cables.length === 0) return [];
  const value = valueIn(doc, result.paramValues);
  const names = new Set(cables.map((f) => f.id));
  const parts = [...result.bodies].filter(([id]) => !names.has(id));
  const size = (b: Box): number => less(b.max, b.min).reduce((n, x) => n * x, 1);
  /** Of the parts whose box is there the smallest: a case has all the others in its box. */
  const at = (p: V3): string | undefined => parts.filter(([, b]) => inside(p, b.bounds, CLOSE)).sort(([, a], [, b]) => size(a.bounds) - size(b.bounds))[0]?.[0];
  const near = (body: string | undefined, p: V3): boolean => body !== undefined && parts.some(([id, b]) => carrier(id) === carrier(body) && inside(p, b.bounds));
  return cables.flatMap((f): CableWay[] => {
    const c = placesAlong(f, value);
    if (!c) return [];
    const [from, to] = [at(c.way[0]!), at(c.way.at(-1)!)];
    const run = c.way.reduce<number[]>((all, p, i) => [...all, i === 0 ? 0 : all[i - 1]! + Math.hypot(...less(p, c.way[i - 1]!))], []);
    const whole = run.at(-1)!;
    // What lies in the parts of an end stays with them: the wire in a case does not leave it when a head turns.
    const out = c.way.findIndex((p) => !near(from, p));
    const into = c.way.findLastIndex((p) => !near(to, p));
    let [a, b] = [out < 0 ? 0 : run[out]! / whole, into < 0 ? 1 : run[into]! / whole];
    if (b - a < SOFT) {
      const middle = Math.min(1 - SOFT / 2, Math.max(SOFT / 2, (a + b) / 2));
      [a, b] = [middle - SOFT / 2, middle + SOFT / 2];
    }
    const share = run.map((r) => {
      const t = Math.min(1, Math.max(0, (r / whole - a) / (b - a)));
      return t * t * (3 - 2 * t);
    });
    return [{ body: f.id, across: c.across, long: c.long, way: c.way, share, ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}) }];
  });
}

/** The outside of a round cable along these places, to draw it. */
export function tubeAlong(way: readonly V3[], across: number, sides = 12): { readonly positions: Float32Array; readonly normals: Float32Array; readonly indices: Uint32Array } {
  const unit = (v: V3): V3 => {
    const long = Math.hypot(...v) || 1;
    return [v[0] / long, v[1] / long, v[2] / long];
  };
  const dirs = way.map((_, i) => unit(less(way[Math.min(i + 1, way.length - 1)]!, way[Math.max(i - 1, 0)]!)));
  const first = dirs[0]!;
  const least = [0, 1, 2].reduce((m, k) => (Math.abs(first[k]!) < Math.abs(first[m]!) ? k : m), 0);
  let side = unit(cross(first, [0, 1, 2].map((k) => (k === least ? 1 : 0)) as unknown as V3));
  const [p, n, t]: [number[], number[], number[]] = [[], [], []];
  way.forEach((at, i) => {
    // The side is carried from place to place, so that the tube does not twist.
    const d = dirs[i]!;
    const k = dot(side, d);
    side = unit([side[0] - k * d[0], side[1] - k * d[1], side[2] - k * d[2]]);
    const other = cross(d, side);
    for (let s = 0; s < sides; s++) {
      const [c, q] = [Math.cos((2 * Math.PI * s) / sides), Math.sin((2 * Math.PI * s) / sides)];
      const out = [0, 1, 2].map((a) => side[a]! * c + other[a]! * q);
      p.push(...out.map((x, a) => at[a]! + (x * across) / 2));
      n.push(...out);
      if (i > 0) {
        const [here, next] = [i * sides + s, i * sides + ((s + 1) % sides)];
        t.push(here - sides, next - sides, next, here - sides, next, here);
      }
    }
  });
  for (const [ring, sign] of [[0, -1], [way.length - 1, 1]] as const) {
    const start = p.length / 3;
    const d = dirs[ring]!;
    for (let s = 0; s < sides; s++) {
      p.push(...p.slice((ring * sides + s) * 3, (ring * sides + s) * 3 + 3));
      n.push(d[0] * sign, d[1] * sign, d[2] * sign);
      if (s > 1) t.push(start, start + (sign > 0 ? s - 1 : s), start + (sign > 0 ? s : s - 1));
    }
  }
  return { positions: new Float32Array(p), normals: new Float32Array(n), indices: new Uint32Array(t) };
}
