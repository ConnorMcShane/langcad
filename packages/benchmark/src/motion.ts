// Checks for parts that work together: a nut on a screw, gears that turn, a hinge. Each body is measured on its own, and is then moved
// against the other one by arithmetic. Two bodies collide where both have material.

import { fit, range } from './fit';
import type { Check, Part } from './checks';
import { Solid, type V3 } from './solid';

export interface Piece {
  readonly id: string;
  readonly solid: Solid;
}

/** The visible bodies, each as a solid of its own. */
export const pieces = (p: Part): Piece[] => p.bodies.flatMap((b) => {
  const mesh = p.built.meshes.get(b.id);
  const solid = mesh && Solid.of([mesh]);
  return solid ? [{ id: b.id, solid }] : [];
});

export function bodies(count: number): Check {
  return {
    id: 'bodies',
    group: 'valid',
    label: `${count} bodies, each one closed solid`,
    weight: 1,
    run: ({ part }) => ({ pass: part.bodies.length === count && part.bodies.every((b) => (b.solids ?? 1) === 1), expected: `${count} bodies, 1 solid each`, actual: part.bodies.map((b) => `${b.id}: ${b.solids ?? 1}`).join(', ') || 'none' }),
  };
}

const middle = (s: Solid, k: number): number => (s.min[k]! + s.max[k]!) / 2;
/** The piece whose middle is nearest to x. */
export const pieceAt = (p: Part, x: number): Solid | null => pieces(p).map((q) => q.solid).sort((a, b) => Math.abs(middle(a, 0) - x) - Math.abs(middle(b, 0) - x))[0] ?? null;
const polar = (cx: number, r: number, t: number, z: number): V3 => [cx + r * Math.cos(t), r * Math.sin(t), z];

// ---- Threads ----

export interface ThreadPair {
  readonly screwX: number;
  readonly nutX: number;
  readonly pitch: number;
  /** Radii that lie inside the thread. */
  readonly radii: readonly [number, number];
  /** A stretch of the screw that is threaded, as long as the measured part of the nut. */
  readonly screwZ: number;
  readonly nutZ: number;
  readonly long: number;
}

/** The share of the thread zone where screw and nut both have material, with the nut slid along by `slide`. */
function clash(a: Solid, b: Solid, t: ThreadPair, slide: number): number {
  let both = 0;
  let all = 0;
  for (const r of range(t.radii[0], t.radii[1], 7)) for (const w of range(0, 2 * Math.PI * (11 / 12), 12)) for (const z of range(0, t.long, 33)) {
    all++;
    if (a.has(polar(t.screwX, r, w, t.screwZ + slide + z)) && b.has(polar(t.nutX, r, w, t.nutZ + z))) both++;
  }
  return both / all;
}

export function threadFits(t: ThreadPair): Check[] {
  const pair = (p: Part): [Solid, Solid] | null => {
    const [a, b] = [pieceAt(p, t.screwX), pieceAt(p, t.nutX)];
    return a && b && a !== b ? [a, b] : null;
  };
  /** Turning a nut by an angle is the same as sliding it by a part of the pitch, so all turns are tried by sliding. */
  const turns = (a: Solid, b: Solid): number[] => range(0, t.pitch * (15 / 16), 16).map((d) => clash(a, b, t, d));
  return [
    fit('pitch', `The screw has a right-hand thread with ${t.pitch} mm pitch`, `a crest every ${t.pitch} mm, rising anticlockwise`, (_s, p) => {
      const a = pair(p)?.[0];
      if (!a) return { pass: false, actual: 'there is no screw and nut' };
      const r = (t.radii[0] + t.radii[1]) / 2;
      const starts = (w: number): number[] => range(0, 4 * t.pitch, 40 * t.pitch + 1).filter((z, i, all) => i > 0 && a.has(polar(t.screwX, r, w, t.screwZ + z)) && !a.has(polar(t.screwX, r, w, t.screwZ + all[i - 1]!)));
      const [s0, s1] = [starts(0.1), starts(0.1 + Math.PI / 2)];
      const gaps = s0.slice(1).map((z, i) => z - s0[i]!);
      const rise = s0.length > 0 && s1.length > 0 ? (((s1[0]! - s0[0]!) % t.pitch) + t.pitch) % t.pitch : NaN;
      const right = Math.abs(rise - t.pitch / 4) < t.pitch / 8;
      return { pass: gaps.length >= 2 && gaps.every((g) => Math.abs(g - t.pitch) < 0.25) && right, actual: gaps.length < 2 ? 'no thread there' : `a crest every ${(gaps.reduce((x, y) => x + y, 0) / gaps.length).toFixed(2)} mm, ${right ? 'right-hand' : 'not right-hand'}` };
    }, { weight: 3 }),
    fit('turns', 'The nut goes on the screw without touching', 'a way to put it on where nothing collides', (_s, p) => {
      const q = pair(p);
      if (!q) return { pass: false, actual: 'there is no screw and nut' };
      const best = Math.min(...turns(...q));
      return { pass: best < 0.004, actual: `at best ${(best * 100).toFixed(1)}% of the thread collides` };
    }, { weight: 4 }),
    fit('holds', 'The thread holds the nut: it cannot be pulled off', 'a collision when it is pulled without turning', (_s, p) => {
      const q = pair(p);
      if (!q) return { pass: false, actual: 'there is no screw and nut' };
      const all = turns(...q);
      const worst = Math.max(...all);
      return { pass: Math.min(...all) < 0.05 && worst > 0.08, actual: `when pulled, ${(worst * 100).toFixed(1)}% of the thread collides` };
    }, { weight: 3 }),
  ];
}

// ---- Gears ----

export interface GearPair {
  readonly teeth: readonly [number, number];
  readonly module: number;
  readonly z: number;
}

export function gearsRun(g: GearPair): Check[] {
  const far = (g.module * (g.teeth[0] + g.teeth[1])) / 2;
  const at = [0, far] as const;
  const pair = (p: Part): [Solid, Solid] | null => {
    const [a, b] = [pieceAt(p, 0), pieceAt(p, far)];
    return a && b && a !== b ? [a, b] : null;
  };
  /** Material of a gear at a place of the sheet when the gear is turned by `turn`. */
  const has = (s: Solid, cx: number, x: number, y: number, turn: number): boolean => {
    const [c, d] = [Math.cos(-turn), Math.sin(-turn)];
    return s.has([cx + (x - cx) * c - y * d, (x - cx) * d + y * c, g.z]);
  };
  const r1 = (g.module * g.teeth[0]) / 2;
  const zone = range(r1 - 1.3 * g.module, r1 + 1.3 * g.module, 27).flatMap((x) => range(-5 * g.module, 5 * g.module, 81).map((y) => [x, y] as const));
  const clash = (a: Solid, b: Solid, one: number, two: number): number => zone.filter(([x, y]) => has(a, 0, x, y, one) && has(b, far, x, y, two)).length / zone.length;
  const tooth = (2 * Math.PI) / g.teeth[0];
  /** Smooth discs never collide either. The teeth must reach into each other: with gear 2 held, gear 1 cannot turn. */
  const held = (a: Solid, b: Solid): number[] => [1, -1].map((d) => clash(a, b, (d * tooth) / 4, 0));
  const reachIn = (a: Solid, b: Solid): boolean => held(a, b).every((c) => c > 0.003);
  return [
    ...([0, 1] as const).map((k) => fit(`teeth-${k + 1}`, `Gear ${k + 1} has ${g.teeth[k]} teeth`, `${g.teeth[k]} teeth on a circle of ${g.module * g.teeth[k]!} mm`, (_s, p) => {
      const s = pair(p)?.[k];
      if (!s) return { pass: false, actual: 'there are no two gears in place' };
      const r = (g.module * g.teeth[k]!) / 2;
      const ring = range(0, 2 * Math.PI * (1439 / 1440), 1440).map((t) => s.has(polar(at[k]!, r, t, g.z)));
      const count = ring.filter((x, i) => x && !ring.at(i - 1)).length;
      return { pass: count === g.teeth[k], actual: `${count} teeth` };
    }, { group: 'structure' })),
    fit('mesh', 'They stand in each other without touching', 'no collision as they are placed', (_s, p) => {
      const q = pair(p);
      if (!q) return { pass: false, actual: 'there are no two gears in place' };
      const c = clash(...q, 0, 0);
      const into = reachIn(...q);
      return { pass: c < 0.002 && into, actual: `${(c * 100).toFixed(2)}% of the contact zone collides${into ? '' : ', and the teeth do not reach into each other'}` };
    }, { weight: 3 }),
    fit('run', 'They turn together, all the way round', `no collision when gear 1 turns and gear 2 follows ${g.teeth[0]} to ${g.teeth[1]}`, (_s, p) => {
      const q = pair(p);
      if (!q) return { pass: false, actual: 'there are no two gears in place' };
      const worst = Math.max(...range(0, 19, 20).map((i) => i * tooth * 1.05).map((t) => clash(...q, t, (-t * g.teeth[0]) / g.teeth[1])));
      const into = reachIn(...q);
      return { pass: worst < 0.003 && into, actual: `at worst ${(worst * 100).toFixed(2)}% of the contact zone collides${into ? '' : ', and the teeth do not reach into each other'}` };
    }, { weight: 4 }),
    fit('drive', 'One drives the other', 'a collision within a quarter of a tooth, both ways, when gear 2 is held', (_s, p) => {
      const q = pair(p);
      if (!q) return { pass: false, actual: 'there are no two gears in place' };
      const both = held(...q);
      return { pass: both.every((c) => c > 0.003), actual: `${both.map((c) => `${(c * 100).toFixed(2)}%`).join(' and ')} collides` };
    }, { weight: 3 }),
  ];
}

// ---- Hinges ----

export interface Hinge {
  /** The pin runs along Y through this x and z. */
  readonly axis: readonly [number, number];
  readonly leaves: readonly [number, number];
}

export function hingeMoves(h: Hinge): Check[] {
  const pair = (p: Part): [Solid, Solid] | null => {
    const [a, b] = [pieceAt(p, h.leaves[0]), pieceAt(p, h.leaves[1])];
    return a && b && a !== b ? [a, b] : null;
  };
  const near = (a: Solid): V3[] => range(-7, 7, 29).flatMap((x) => range(-7, 7, 29).flatMap((z) => range(a.min[1] + 0.2, a.max[1] - 0.2, 41).map((y): V3 => [h.axis[0] + x, y, h.axis[1] + z])));
  /** How many places both have when the second is turned about the pin and moved. */
  const clash = (a: Solid, b: Solid, turn: number, by: V3): number => {
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    return near(a).filter((p) => {
      const [x, y, z] = [p[0] - by[0] - h.axis[0], p[1] - by[1], p[2] - by[2] - h.axis[1]];
      return a.has(p) && b.has([h.axis[0] + x * c + z * s, y, h.axis[1] - x * s + z * c]);
    }).length;
  };
  return [
    fit('swings', 'It swings from flat to upright', 'no collision from 0 to 90 degrees', (_s, p) => {
      const q = pair(p);
      if (!q) return { pass: false, actual: 'there are no two leaves in place' };
      const worst = Math.max(...range(0, 90, 7).map((d) => clash(...q, (d * Math.PI) / 180, [0, 0, 0])));
      return { pass: worst === 0, actual: `at worst ${worst} places collide` };
    }, { weight: 4 }),
    fit('captive', 'The pin holds the leaves together', 'a collision when a leaf is pulled 2 mm along, up or down', (_s, p) => {
      const q = pair(p);
      if (!q) return { pass: false, actual: 'there are no two leaves in place' };
      const held = ([[2, 0, 0], [0, 0, 2], [0, 0, -2], [0, 2, 0], [0, -2, 0]] as V3[]).filter((by) => clash(...q, 0, by) > 0).length;
      return { pass: held === 5, actual: `held in ${held} of 5 directions` };
    }, { weight: 3 }),
  ];
}
