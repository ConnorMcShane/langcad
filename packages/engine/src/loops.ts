// Parts that go round in a loop: a crank, its rod and what the rod pushes. A second hinge on a part closes the loop. One joint of it then
// leads, and the others stand wherever the second hinge stays together. That place is found in small steps from how it is drawn, so that
// it is the one a real linkage would reach, and not another that also fits.

import type { SourceSpan } from '@cad/document';
import type { Drive, Line, Mechanism, Pose } from './moving';

type V3 = readonly [number, number, number];
type Values = ReadonlyMap<string, number>;
/** Where the bodies are when every joint is set. */
type Poses = (values: Values) => ReadonlyMap<string, Pose>;

/** A second hinge: this line of the one part stays on the same line of the other one, or of the ground. */
export interface Closing {
  readonly id: string;
  readonly body: string;
  readonly on?: string;
  readonly line: Line;
}

export interface Loops {
  readonly closing: readonly Closing[];
  /** The joints that follow, and the one that is set for each. */
  readonly follow: readonly (Drive & { readonly by: string })[];
  /** The joints that are set. */
  readonly leads: readonly { readonly id: string; readonly step: number }[];
}

/** The hinge may come apart by this much, only by rounding (mm). */
const TOGETHER = 1e-4;
/** A place this far along the axis shows whether the two parts still turn about the same line (mm). */
const ALONG = 10;
const TINY = 1e-6;
/** No joint turns further than this in one step: that would be a leap to the other place that fits. */
const LEAP = 0.7;
const DEGREE = Math.PI / 180;

const put = (m: Pose | undefined, p: V3): V3 => (m ? ([0, 4, 8].map((r) => m[r]! * p[0] + m[r + 1]! * p[1] + m[r + 2]! * p[2] + m[r + 3]!) as unknown as V3) : p);
const dot = (a: readonly number[], b: readonly number[]): number => a.reduce((s, x, i) => s + x * b[i]!, 0);

function gaps(closing: readonly Closing[], poses: ReadonlyMap<string, Pose>): number[] {
  return closing.flatMap((c) => [0, ALONG].flatMap((far) => {
    const p = c.line.point.map((x, i) => x + far * c.line.dir[i]!) as unknown as V3;
    const [a, b] = [put(poses.get(c.body), p), put(c.on === undefined ? undefined : poses.get(c.on), p)];
    return a.map((x, i) => x - b[i]!);
  }));
}

/** Solves the small square system, or null when it has no one answer. */
function solve(a: number[][], b: number[]): number[] | null {
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let k = 0; k < m.length; k++) {
    const best = m.slice(k).reduce((top, row, i) => (Math.abs(row[k]!) > Math.abs(m[top]![k]!) ? k + i : top), k);
    [m[k], m[best]] = [m[best]!, m[k]!];
    if (Math.abs(m[k]![k]!) < 1e-15) return null;
    for (let i = 0; i < m.length; i++) {
      if (i === k) continue;
      const f = m[i]![k]! / m[k]![k]!;
      for (let c = k; c <= m.length; c++) m[i]![c]! -= f * m[k]![c]!;
    }
  }
  return m.map((row, i) => row[m.length]! / row[i]!);
}

/** The settings of the followers that keep the loops together, from a guess that is close, or null. */
function closed(l: Loops, poses: Poses, set: Values, guess: readonly number[]): number[] | null {
  const off = (x: readonly number[]): number[] => gaps(l.closing, poses(new Map([...set, ...l.follow.map((f, i) => [f.id, x[i]!] as const)])));
  let x = [...guess];
  let now = off(x);
  for (let round = 0; round < 25; round++) {
    const far = Math.max(...now.map(Math.abs));
    if (far < TOGETHER / 100) break;
    const slopes = x.map((_, i) => off(x.map((v, k) => (k === i ? v + TINY : v))).map((v, r) => (v - now[r]!) / TINY));
    const step = solve(slopes.map((a, i) => slopes.map((b, k) => dot(a, b) + (i === k ? 1e-9 : 0))), slopes.map((a) => -dot(a, now)));
    if (!step) return null;
    let part = 1;
    for (; part > 0.01; part /= 2) {
      const next = x.map((v, i) => v + part * step[i]!);
      const there = off(next);
      if (dot(there, there) < dot(now, now)) {
        [x, now] = [next, there];
        break;
      }
    }
    if (part <= 0.01) break;
  }
  const leapt = l.follow.some((f, i) => f.unit === 'angle' && Math.abs(x[i]! - guess[i]!) > LEAP);
  return Math.max(...now.map(Math.abs)) < TOGETHER && !leapt ? x : null;
}

/** The places found so far, by the number of steps that each leading joint is away from how it is drawn. */
const found = new WeakMap<Loops, Map<string, number[] | null>>();

/** All settings, with those of the joints that follow. `reached` is false when the linkage cannot go so far: it then stands where it got to. */
export function settled(l: Loops, poses: Poses, values: Values): { readonly values: Values; readonly reached: boolean } {
  const known = found.get(l) ?? new Map<string, number[] | null>();
  found.set(l, known);
  const steps = l.leads.map(() => 0);
  const start = l.follow.map(() => 0);
  let [last, now] = [start, start];
  const at = (exact: boolean): Values => new Map([...values, ...l.leads.map((d, i) => [d.id, exact ? (values.get(d.id) ?? 0) : steps[i]! * d.step] as const)]);
  const whole = (set: Values, x: readonly number[]): Values => new Map([...set, ...l.follow.map((f, i) => [f.id, x[i]!] as const)]);
  for (const [i, d] of l.leads.entries()) {
    const to = Math.trunc((values.get(d.id) ?? 0) / d.step);
    last = now;
    while (steps[i] !== to) {
      const before = at(false);
      steps[i]! += Math.sign(to);
      const key = steps.join();
      // It goes on as it went, so that it passes the place where the parts lie in one line.
      if (!known.has(key)) known.set(key, closed(l, poses, at(false), now.map((x, k) => 2 * x - last[k]!)) ?? closed(l, poses, at(false), now));
      const next = known.get(key);
      if (!next) return { values: whole(before, now), reached: false };
      [last, now] = [now, next];
    }
  }
  const set = at(true);
  const end = closed(l, poses, set, now);
  return end ? { values: whole(set, end), reached: true } : { values: whole(at(false), now), reached: false };
}

export interface Lost {
  readonly id: string;
  readonly span: SourceSpan;
  readonly why: string;
}

/** Which joints of the loops lead and which follow, and how far those that lead can go. */
export function withLoops(m: Mechanism, closing: readonly (Closing & { readonly span: SourceSpan })[], posesFor: (m: Mechanism, values: Values) => ReadonlyMap<string, Pose>): Mechanism {
  if (closing.length === 0) return m;
  // What a cam pushes is set already, so in a loop it leads.
  const pushed = new Set((m.rests ?? []).map((r) => r.drive));
  const able = [...m.drives, ...pushed];
  const poses: Poses = (values) => posesFor(m, values);
  const none = new Map<string, number>();
  const slope = (c: Closing, d: Drive): number[] => {
    const [a, b] = [none, new Map([[d.id, TINY]])].map((v) => gaps([c], poses(v)));
    return b!.map((x, i) => (x - a![i]!) / TINY);
  };
  // The joints that move the two sides of a hinge apart, and the hinges that share such a joint.
  const groups: { closing: (typeof closing)[number][]; drives: Set<Drive> }[] = [];
  for (const c of closing) {
    const drives = new Set(able.filter((d) => Math.hypot(...slope(c, d)) > 1e-3));
    const same = groups.filter((g) => [...drives].some((d) => g.drives.has(d)));
    for (const g of same) groups.splice(groups.indexOf(g), 1);
    groups.push({ closing: [...same.flatMap((g) => g.closing), c], drives: new Set([...same.flatMap((g) => [...g.drives]), ...drives]) });
  }
  const moving = new Set(m.joints.flatMap((j) => (j.kind === 'fixed' ? [] : [j.body])));
  for (let n = -1; n !== moving.size; ) {
    n = moving.size;
    for (const j of m.joints) if (j.kind === 'fixed' && moving.has(j.on)) moving.add(j.body);
  }
  /** What a person sets last: a joint in the middle of the loop, then a slider. A crank, or what a gear drives, leads. */
  const rank = (d: Drive): number => {
    const j = m.joints.find((x) => x.id === d.id);
    return pushed.has(d) ? 4 : m.joints.some((x) => x.kind === 'gears' && x.by === d.body) ? 3 : j && 'on' in j && j.on !== undefined && moving.has(j.on) ? 0 : d.unit === 'length' ? 1 : 2;
  };
  const lost: Lost[] = [];
  const kept: Closing[] = [];
  const follow: Loops['follow'][number][] = [];
  const leads: Loops['leads'][number][] = [];
  const range = new Map<string, Drive>();
  for (const g of groups) {
    const all = [...g.drives].sort((a, b) => rank(a) - rank(b) || able.indexOf(b) - able.indexOf(a));
    const basis: number[][] = [];
    const [followers, leaders]: [Drive[], Drive[]] = [[], []];
    for (const d of all) {
      const column = g.closing.flatMap((c) => slope(c, d));
      const long = Math.hypot(...column);
      const rest = basis.reduce((v, b) => { const k = dot(v, b); return v.map((x, i) => x - k * b[i]!); }, column);
      const left = Math.hypot(...rest);
      if (left < 1e-4 * long) leaders.push(d);
      else {
        basis.push(rest.map((x) => x / left));
        followers.push(d);
      }
    }
    const say = (why: string): void => { lost.push(...g.closing.map((c) => ({ id: c.id, span: c.span, why }))); };
    if (leaders.length === 0 || followers.some((d) => pushed.has(d))) {
      say('with this second hinge nothing can move any more. A loop needs three other joints that move, such as a crank on the base, a rod on the crank, and what the rod pushes on a slider or a hinge of its own, and all its hinges the same way');
      continue;
    }
    const step = (d: Drive): number => (d.unit === 'angle' ? 3 * DEGREE : Math.max(0.5, (d.to - d.from) / 120));
    const l: Loops = { closing: g.closing.map(({ span: _, ...c }) => c), follow: followers.map((d) => ({ ...d, by: leaders[0]!.id })), leads: leaders.map((d) => ({ id: d.id, step: step(d) })) };
    const goes = (d: Drive, v: number): boolean => settled(l, poses, new Map([[d.id, v]])).reached;
    const cut = leaders.map((d): Drive => {
      const end = (to: number): number => {
        const s = Math.sign(to) * step(d);
        let good = 0;
        while (Math.abs(good) < Math.abs(to) && goes(d, Math.abs(good + s) > Math.abs(to) ? to : good + s)) good = Math.abs(good + s) > Math.abs(to) ? to : good + s;
        if (good === to) return to;
        let bad = Math.abs(good + s) > Math.abs(to) ? to : good + s;
        for (let i = 0; i < 12; i++) {
          const half = (good + bad) / 2;
          if (goes(d, half)) good = half;
          else bad = half;
        }
        return good;
      };
      const [from, to] = [end(d.from), end(d.to)];
      return from === d.from && to === d.to ? d : { ...d, from, to, ends: true };
    });
    if (cut.every((d) => d.to - d.from < (d.unit === 'angle' ? DEGREE : 0.2))) {
      say('its parts are drawn where they cannot move. Draw them a little further on, so that they do not all lie in one line, and give all hinges of the loop the same axis direction');
      continue;
    }
    for (const d of cut) range.set(d.id, d);
    kept.push(...l.closing);
    follow.push(...l.follow);
    leads.push(...l.leads);
  }
  const after = new Set(follow.map((f) => f.id));
  return {
    ...m, drives: m.drives.filter((d) => !after.has(d.id)).map((d) => range.get(d.id) ?? d), lost: [...m.lost, ...lost],
    ...(kept.length > 0 ? { loops: { closing: kept, follow, leads } } : {}),
  };
}
