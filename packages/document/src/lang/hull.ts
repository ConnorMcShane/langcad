// The outline round circles, as a band pulled tight about them: straight sides that touch the circles, and round ends. With a waist,
// the two sides of a pair of circles are arcs that curve in. Every point is a formula of the given places and sizes, so the outline
// follows a param. Which circles the band touches, and in which order, is decided once, from the numbers.

import type { Len } from './compile-types';
import { fmt, type Spot } from './sketch';

export interface Round {
  readonly center: Spot;
  readonly radius: Len;
}

export type HullCurve =
  | { readonly kind: 'line'; readonly from: Spot; readonly to: Spot }
  /** `on` is the circle it is a part of; a waist has a center of its own. An arc runs anticlockwise from `from` to `to`. */
  | { readonly kind: 'arc'; readonly on: number | Spot; readonly from: Spot; readonly to: Spot };

export type Hull = { readonly curves: readonly HullCurve[] } | { readonly wrong: string; readonly hint: string };

const literal = (e: Len): boolean => /^-?[\d.]+(e-?\d+)? mm$/.test(e.text);

/** A formula over lengths, or its value when every length in it is a plain number. */
function formula(from: readonly Len[]): (text: string, num: number) => Len {
  const plain = from.every(literal);
  return (text, num) => (plain ? { text: `${fmt(num)} mm`, num } : { text, num });
}

const EPS = 1e-7;

export function hullOf(rounds: readonly Round[], waist?: Len): Hull {
  return waist ? waisted(rounds[0]!, rounds[1]!, waist) : tight(rounds);
}

interface Way {
  readonly j: number;
  /** The way the side faces, as an angle, and how long it is. */
  readonly facing: number;
  readonly far: number;
}

function tight(rounds: readonly Round[]): Hull {
  const at = (i: number): readonly [number, number, number] => [rounds[i]!.center[0].num, rounds[i]!.center[1].num, rounds[i]!.radius.num];
  // A side from circle i to circle j that leaves every circle on its left.
  const ways = (i: number): Way[] => rounds.flatMap((_, j) => {
    const [xi, yi, ri] = at(i);
    const [xj, yj, rj] = at(j);
    const [dx, dy] = [xj - xi, yj - yi];
    const d = Math.hypot(dx, dy);
    if (i === j || d <= Math.abs(ri - rj) + EPS) return [];
    const k = (ri - rj) / d;
    const h = Math.sqrt(1 - k * k);
    const [nx, ny] = [(k * dx + h * dy) / d, (k * dy - h * dx) / d];
    const reach = nx * xi + ny * yi + ri;
    return rounds.every((_r, m) => nx * at(m)[0] + ny * at(m)[1] + at(m)[2] <= reach + EPS) ? [{ j, facing: Math.atan2(ny, nx), far: d }] : [];
  });
  const first = rounds.findIndex((_, i) => ways(i).length > 0);
  if (first < 0) return { wrong: 'one of the circles holds all the others, so there is no outline round them', hint: 'Move the circles further apart, or use circle.' };
  const later = (a: number, b: number): number => {
    const t = (b - a) % (2 * Math.PI);
    return t < -EPS ? t + 2 * Math.PI : t > 2 * Math.PI - EPS ? 0 : Math.max(0, t);
  };
  const sides: { i: number; way: Way }[] = [];
  let i = first;
  let way = ways(first).sort((a, b) => a.facing - b.facing || b.far - a.far)[0]!;
  while (sides.length <= 2 * rounds.length) {
    if (sides.some((s) => s.i === i && s.way.j === way.j)) break;
    sides.push({ i, way });
    const from = way.facing;
    i = way.j;
    // On round this circle to the next side; of two sides in one line, the longer one.
    way = ways(i).sort((a, b) => {
      const turn = later(from, a.facing) - later(from, b.facing);
      return Math.abs(turn) > EPS ? turn : b.far - a.far;
    })[0]!;
  }
  const ends = sides.map((s) => side(rounds[s.i]!, rounds[s.way.j]!));
  return {
    curves: sides.flatMap((s, n): HullCurve[] => {
      const next = (n + 1) % sides.length;
      const line: HullCurve = { kind: 'line', from: ends[n]![0], to: ends[n]![1] };
      return later(s.way.facing, sides[next]!.way.facing) < 1e-6 ? [line] : [line, { kind: 'arc', on: s.way.j, from: ends[n]![1], to: ends[next]![0] }];
    }),
  };
}

/** The two ends of the side from circle a to circle b, with both on its left. */
function side(a: Round, b: Round): readonly [Spot, Spot] {
  const f = formula([...a.center, a.radius, ...b.center, b.radius]);
  const { x, y, d, text } = across(a, b);
  const k = (a.radius.num - b.radius.num) / d;
  const h = Math.sqrt(1 - k * k);
  const lean = `((${a.radius.text}) - (${b.radius.text})) / ${text.d}`;
  const rest = `sqrt(1 - (${lean})^2)`;
  const end = (c: Round): Spot => [
    f(`${c.center[0].text} + (${c.radius.text}) * (${lean} * ${text.x} + ${rest} * ${text.y}) / ${text.d}`, c.center[0].num + (c.radius.num * (k * x + h * y)) / d),
    f(`${c.center[1].text} + (${c.radius.text}) * (${lean} * ${text.y} - ${rest} * ${text.x}) / ${text.d}`, c.center[1].num + (c.radius.num * (k * y - h * x)) / d),
  ];
  return [end(a), end(b)];
}

function across(a: Round, b: Round) {
  const [x, y] = [b.center[0].num - a.center[0].num, b.center[1].num - a.center[1].num];
  const [tx, ty] = [0, 1].map((c) => `((${b.center[c]!.text}) - (${a.center[c]!.text}))`) as [string, string];
  return { x, y, d: Math.hypot(x, y), text: { x: tx, y: ty, d: `sqrt(${tx}^2 + ${ty}^2)` } };
}

/**
 * Two circles, and on each side an arc that touches both from outside and comes as near to the middle line as half the waist.
 * With a and b what the radii have over half the waist, the arc lies `s` along the way from the first circle:
 * s = (d^2 + b (a - b)) / (d + sqrt(b / a (d^2 - (a - b)^2))), and its radius is ((s^2 - a^2) / a - waist) / 2.
 */
function waisted(one: Round, two: Round, waist: Len): Hull {
  const f = formula([...one.center, one.radius, ...two.center, two.radius, waist]);
  const { x, y, d, text } = across(one, two);
  const w = waist.num / 2;
  const [a, b] = [one.radius.num - w, two.radius.num - w];
  if (!(a > EPS && b > EPS)) return { wrong: `the waist of ${fmt(waist.num)} mm is not narrower than both circles`, hint: 'The waist is the narrowest place between them. Leave it out for straight sides.' };
  if (d <= Math.abs(a - b) + EPS) return { wrong: 'one of the circles holds the other', hint: 'Move the circles further apart.' };
  const s = (d * d + b * (a - b)) / (d + Math.sqrt((b / a) * (d * d - (a - b) ** 2)));
  const r = ((s * s - a * a) / a - 2 * w) / 2;
  if (!(r > EPS)) return { wrong: 'the circles are too near each other for this waist', hint: 'Move them further apart, or make the waist wider.' };
  const W = `(${waist.text}) / 2`;
  const [A, B] = [`((${one.radius.text}) - ${W})`, `((${two.radius.text}) - ${W})`];
  const S = `((${text.d}^2 + ${B} * (${A} - ${B})) / (${text.d} + sqrt(${B} / ${A} * (${text.d}^2 - (${A} - ${B})^2))))`;
  const R = `(((${S}^2 - ${A}^2) / ${A} - (${waist.text})) / 2)`;
  /** A place `along` the middle line from the first circle, and `off` it: to the right for sign -1. */
  const place = (along: readonly [string, number], off: readonly [string, number], sign: 1 | -1): Spot => [
    f(`${one.center[0].text} + (${along[0]} * ${text.x} ${sign === 1 ? '-' : '+'} ${off[0]} * ${text.y}) / ${text.d}`, one.center[0].num + (along[1] * x - sign * off[1] * y) / d),
    f(`${one.center[1].text} + (${along[0]} * ${text.y} ${sign === 1 ? '+' : '-'} ${off[0]} * ${text.x}) / ${text.d}`, one.center[1].num + (along[1] * y + sign * off[1] * x) / d),
  ];
  const Q = [`(${W} + ${R})`, w + r] as const;
  const share = (c: Round): readonly [string, number] => [`((${c.radius.text}) / ((${c.radius.text}) + ${R}))`, c.radius.num / (c.radius.num + r)];
  const [p, q] = [share(one), share(two)];
  const touch = (first: boolean, sign: 1 | -1): Spot => first
    ? place([`(${S} * ${p[0]})`, s * p[1]], [`(${Q[0]} * ${p[0]})`, Q[1] * p[1]], sign)
    : place([`(${text.d} + (${S} - ${text.d}) * ${q[0]})`, d + (s - d) * q[1]], [`(${Q[0]} * ${q[0]})`, Q[1] * q[1]], sign);
  const middle = (sign: 1 | -1): Spot => place([S, s], Q, sign);
  return {
    curves: [
      { kind: 'arc', on: middle(-1), from: touch(false, -1), to: touch(true, -1) },
      { kind: 'arc', on: 1, from: touch(false, -1), to: touch(false, 1) },
      { kind: 'arc', on: middle(1), from: touch(true, 1), to: touch(false, 1) },
      { kind: 'arc', on: 0, from: touch(true, 1), to: touch(true, -1) },
    ],
  };
}
