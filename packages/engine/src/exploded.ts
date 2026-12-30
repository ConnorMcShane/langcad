// How an assembly comes apart: which part slides out first, which way, and how far to draw it from its place. Worked out from the
// shapes alone, by taking away one part at a time that nothing blocks. Read backwards, it is the order to put the parts together.

import { AT_REST, type Pose } from './moving';
import { once } from './once';
import { Solid, type V3 } from './solid';

export type Way = 'X' | '-X' | 'Y' | '-Y' | 'Z' | '-Z';

export interface PartHint {
  /** A screw, nut, washer or bearing: it goes on last, and comes off the way it faces. */
  readonly facing?: Way;
  /** The exact way it faces, when it was turned to face along none of the axes. `facing` is then the nearest one. */
  readonly dir?: V3;
  /** Of the bought parts, the highest goes on last. */
  readonly last?: number;
  /** The part that stands still and holds the others: the first one. */
  readonly still?: true;
  /** A motor, a control or a board. What is made for it, such as a knob on its shaft, goes on after it. */
  readonly bought?: true;
  /** How deep the thread of a screw may cut into the parts it holds (mm). */
  readonly bite?: number;
  /** How long a screw is, without its head (mm). */
  readonly long?: number;
  /** How thick the thread of a screw is (mm). */
  readonly thick?: number;
  /** An insert that is melted into the part round it: how long and how wide it is (mm). It goes in before anything goes on that part. */
  readonly melts?: { readonly long: number; readonly across: number };
  /** The gears it runs with. Slanted teeth go into each other when a part turns on its way in. */
  readonly runsWith?: readonly string[];
  /** The body with the rack that it rolls along, which way that goes, and how deep the teeth are (mm). It can go in at the end of the rack. */
  readonly rolls?: { readonly on: string; readonly dir: V3; readonly deep: number };
  /** What a person needs in the hand to put it in, such as "2.5 mm hex key". */
  readonly tool?: string;
  /** Where each one of them sits. */
  readonly places?: readonly V3[];
  /** A cable: it bends, so it is in no other part's way and needs no straight way in. */
  readonly bends?: true;
  /** Where a cable starts and ends. It goes in as soon as the parts there are in. */
  readonly ends?: readonly V3[];
  /** Places along the middle of a cable, and how thick it is (mm). */
  readonly run?: { readonly way: readonly V3[]; readonly across: number };
}

export interface Box {
  readonly min: readonly number[];
  readonly max: readonly number[];
}

/** One part, in the order of putting them together. */
export interface FitStep {
  readonly body: string;
  /** The way it comes out. It goes in the other way. Undefined for the first part, and for one that cannot slide out. */
  readonly out?: Way;
  /** The exact way, when that is along none of the axes, as on a front that leans back. `out` is then the nearest one. */
  readonly dir?: V3;
  /** A short move that ends its way in (mm), after it came in from the side where there is room: a knob that goes in through the back and then up into its hole. */
  readonly last?: V3;
  /** Where the exploded view draws it, from its own place (mm). */
  readonly offset: V3;
  /** The part it sits on or in. */
  readonly on?: string;
  /** The outermost part it lies over on its way out, such as the upper of two plates for their bolt. It goes along when that one is moved. */
  readonly over?: string;
  /** Nothing lets it slide out, along X, Y, Z or square to a flat face of its own, nor after a short move first, while the parts before it are there. */
  readonly stuck?: true;
  /** A cable, laid in when the parts it joins are there. */
  readonly bends?: true;
  /** It is put on this part while that one is still apart from the rest, such as a board on the lid of its case. */
  readonly group?: string;
  /** What is on this part already when it goes in. Those steps come before this one, each with this part as its `group`. */
  readonly carries?: readonly string[];
  /** A cable that is joined just before this part goes in, as its end is on that part or on what that part carries. */
  readonly before?: string;
  /** For a part that is stuck: what it runs into first, each way, and where. */
  readonly inWay?: readonly InWay[];
}

export interface InWay {
  readonly way: Way;
  readonly body: string;
  readonly at: V3;
}

const WAYS: readonly { readonly way: Way; readonly k: 0 | 1 | 2; readonly s: 1 | -1 }[] = [
  { way: 'Z', k: 2, s: 1 }, { way: '-Z', k: 2, s: -1 }, { way: 'X', k: 0, s: 1 }, { way: '-X', k: 0, s: -1 }, { way: 'Y', k: 1, s: 1 }, { way: '-Y', k: 1, s: -1 },
];
/** Turns the axes round so that the third one is X, Y or Z. */
const TURN: readonly ((p: V3) => V3)[] = [(p) => [p[1], p[2], p[0]], (p) => [p[2], p[0], p[1]], (p) => p];
/** The shape with X, Y or Z as its third axis. */
const alongAxis = (s: Solid, k: number): Solid => (k === 2 ? s : s.seen(`axis ${k}`, TURN[k]!));
/** And back again. */
const BACK = [TURN[1]!, TURN[0]!, TURN[2]!] as const;
const LINES = 40;
/** Faces that lie against each other, and round faces made of flat pieces, touch by this much (mm). */
const SKIN = 0.15;

/** Whether a part can leave each way, and where it would run into the other when it cannot. */
interface Pass {
  readonly up: boolean;
  readonly down: boolean;
  readonly atUp?: V3;
  readonly atDown?: V3;
}

/** Whether `a` can leave along the axis past `b`, up and down. `a` and `b` are turned so that this axis is their third. */
const passes = (a: Solid, b: Solid, skin: number): Pass => once(a, b, `passes ${skin}`, () => passesNow(a, b, skin));

function passesNow(a: Solid, b: Solid, skin: number): Pass {
  let [up, down] = [true, true];
  let atUp: V3 | undefined;
  let atDown: V3 | undefined;
  const lo = [0, 1].map((k) => Math.max(a.min[k]!, b.min[k]!));
  const hi = [0, 1].map((k) => Math.min(a.max[k]!, b.max[k]!));
  if (lo.some((x, k) => hi[k]! - x < 2 * skin)) return { up, down };
  /** Not only a graze along the side. */
  const deep = (s: Solid, x: number, y: number, z: number): boolean => ([[skin, 0], [-skin, 0], [0, skin], [0, -skin]] as const).every(([dx, dy]) => s.has([x + dx, y + dy, z]));
  for (let i = 0; i < LINES; i++) {
    for (let j = 0; j < LINES; j++) {
      const x = lo[0]! + ((i + 0.5) / LINES) * (hi[0]! - lo[0]!);
      const y = lo[1]! + ((j + 0.5) / LINES) * (hi[1]! - lo[1]!);
      const p = a.crossings(x, y);
      const q = p.length > 0 ? b.crossings(x, y) : p;
      for (let m = 0; m + 1 < p.length; m += 2) {
        for (let n = 0; n + 1 < q.length; n += 2) {
          // Only the piece of b that a has to go past: a thin shaft may be one with a thick gearbox behind it.
          const blocksUp = up && q[n + 1]! > p[m]! + 2 * skin && deep(b, x, y, (Math.max(q[n]!, p[m]!) + q[n + 1]!) / 2);
          const blocksDown = down && q[n]! < p[m + 1]! - 2 * skin && deep(b, x, y, (q[n]! + Math.min(q[n + 1]!, p[m + 1]!)) / 2);
          if (!blocksUp && !blocksDown) continue;
          if (!deep(a, x, y, (p[m]! + p[m + 1]!) / 2)) continue;
          // The surface it meets first, or the middle of what is around it already.
          if (blocksUp) [up, atUp] = [false, [x, y, Math.max(q[n]!, Math.min(p[m]!, q[n + 1]!))]];
          if (blocksDown) [down, atDown] = [false, [x, y, Math.min(q[n + 1]!, Math.max(p[m + 1]!, q[n]!))]];
          if (!up && !down) return { up, down, atUp: atUp!, atDown: atDown! };
        }
      }
    }
  }
  return { up, down, ...(atUp ? { atUp } : {}), ...(atDown ? { atDown } : {}) };
}

/** How far `a` can go along the axis before it meets `b`, up and down (mm). `a` and `b` are turned so that this axis is their third. */
const roomTo = (a: Solid, b: Solid, skin: number): { readonly up: number; readonly down: number } => once(a, b, `room ${skin}`, () => roomNow(a, b, skin));

function roomNow(a: Solid, b: Solid, skin: number): { readonly up: number; readonly down: number } {
  let [up, down] = [Infinity, Infinity];
  const lo = [0, 1].map((k) => Math.max(a.min[k]!, b.min[k]!));
  const hi = [0, 1].map((k) => Math.min(a.max[k]!, b.max[k]!));
  if (lo.some((x, k) => hi[k]! - x < 2 * skin)) return { up, down };
  for (let i = 0; i < LINES; i++) {
    for (let j = 0; j < LINES; j++) {
      const x = lo[0]! + ((i + 0.5) / LINES) * (hi[0]! - lo[0]!);
      const y = lo[1]! + ((j + 0.5) / LINES) * (hi[1]! - lo[1]!);
      const p = a.crossings(x, y);
      const q = p.length > 0 ? b.crossings(x, y) : p;
      for (let m = 0; m + 1 < p.length; m += 2) {
        for (let n = 0; n + 1 < q.length; n += 2) {
          if (q[n + 1]! > p[m]! + 2 * skin) up = Math.min(up, Math.max(0, q[n]! - p[m + 1]!));
          if (q[n]! < p[m + 1]! - 2 * skin) down = Math.min(down, Math.max(0, p[m]! - q[n + 1]!));
        }
      }
    }
  }
  return { up, down };
}

/** How far `a` has to go each way to be past `b` (mm), the shortest way first. For two parts that are in each other. */
export function partedBy(a: Solid, b: Solid): { readonly way: Way; readonly by: number }[] {
  return WAYS.map(({ way, k, s }) => {
    const [p, q] = [alongAxis(a, k), alongAxis(b, k)];
    let by = 0;
    const lo = [0, 1].map((c) => Math.max(p.min[c]!, q.min[c]!));
    const hi = [0, 1].map((c) => Math.min(p.max[c]!, q.max[c]!));
    for (let i = 0; i < LINES; i++) for (let j = 0; j < LINES; j++) {
      const [x, y] = [lo[0]! + ((i + 0.5) / LINES) * (hi[0]! - lo[0]!), lo[1]! + ((j + 0.5) / LINES) * (hi[1]! - lo[1]!)];
      const own = p.crossings(x, y);
      const other = own.length > 0 ? q.crossings(x, y) : own;
      if (other.length > 0) by = Math.max(by, s > 0 ? other.at(-1)! - own[0]! : own.at(-1)! - other[0]!);
    }
    return { way, by };
  }).filter((x) => x.by > 0).sort((x, y) => x.by - y.by);
}

/** Whether one part can slide away past another. `bite` is how deep the thread of a screw may cut into the other (mm). */
export function canLeave(a: Solid, b: Solid, way: Way, bite = 0): boolean {
  const { k, s } = WAYS.find((w) => w.way === way)!;
  return passes(alongAxis(a, k), alongAxis(b, k), SKIN + bite)[s > 0 ? 'up' : 'down'];
}

/** How far a part goes to be drawn clear of the others, with a gap. Others that it does not pass do not count. */
export function clearBy(here: Box, dir: V3, others: readonly Box[], gap: number): number {
  return others.reduce((by, b) => {
    // Over which stretch of the way the two boxes lie over each other, seen along each axis.
    let [from, to] = [-Infinity, Infinity];
    for (const k of [0, 1, 2]) {
      const [lo, hi, d] = [b.min[k]! - here.max[k]!, b.max[k]! - here.min[k]!, dir[k]!];
      if (Math.abs(d) < 1e-9) {
        if (lo >= 0 || hi <= 0) return by;
        continue;
      }
      from = Math.max(from, Math.min(lo / d, hi / d));
      to = Math.min(to, Math.max(lo / d, hi / d));
    }
    return from < to ? Math.max(by, gap + to) : by;
  }, gap);
}

/** The way as a direction. */
export function dirOf(way: Way): V3 {
  const { k, s } = WAYS.find((w) => w.way === way)!;
  return [0, 1, 2].map((i) => (i === k ? s : 0)) as unknown as V3;
}

/** The axis that a direction is nearest to. */
export function nearestWay(d: V3): Way {
  return WAYS.reduce((a, b) => (b.s * d[b.k]! > a.s * d[a.k]! + 1e-9 ? b : a)).way;
}

/** Two directions square to a third and to each other. For an axis they are the next two axes. */
export function acrossOf(d: V3): readonly [V3, V3] {
  const k = 'XYZ'.indexOf(nearestWay(d).slice(-1));
  const next = [0, 1, 2].map((i) => (i === (k + 1) % 3 ? 1 : 0));
  const along = next.reduce<number>((n, x, i) => n + x * d[i]!, 0);
  const u = next.map((x, i) => x - along * d[i]!);
  const long = Math.hypot(...u);
  const [a, b, c] = u.map((x) => x / long) as [number, number, number];
  const sign = Math.sign(d[k as 0 | 1 | 2]);
  return [[a, b, c], [sign * (d[1] * c - d[2] * b), sign * (d[2] * a - d[0] * c), sign * (d[0] * b - d[1] * a)]];
}

const unit = (d: V3): V3 => { const l = Math.hypot(...d) || 1; return [d[0] / l, d[1] / l, d[2] / l]; };
const isAxis = (d: V3): boolean => d.some((x) => Math.abs(x) > 1 - 1e-6);

/** Whether `b` is the part that an insert `a` is melted into: there is plastic round its middle. */
function holds(b: Solid, a: PartHint): boolean {
  const d = a.dir ?? dirOf(a.facing!);
  const [u, v] = acrossOf(d);
  const r = a.melts!.across / 2 + 0.3;
  return (a.places ?? []).some((o) => Array.from({ length: 8 }, (_, i) => ((i + 0.37) * Math.PI) / 4).some((w) => b.has([0, 1, 2].map((c) => o[c]! - (d[c]! * a.melts!.long) / 2 + r * (u[c]! * Math.cos(w) + v[c]! * Math.sin(w))) as unknown as V3)));
}

/** Whether a screw goes into `b`: there is material round its thread, or `b` is an insert, a nut or a washer on its line. */
function screwed(a: PartHint | undefined, id: string, solids: ReadonlyMap<string, Solid>, hints: ReadonlyMap<string, PartHint>): boolean {
  if (!a?.thick || !a.long || !a.facing || !a.places) return false;
  const [d, long, b, h] = [a.dir ?? dirOf(a.facing), a.long, solids.get(id)!, hints.get(id)];
  if (h?.thick) return false;
  if (h?.facing && h.places) {
    return a.places.some((o) => h.places!.some((p) => {
      const by = p.map((x, k) => x - o[k]!) as unknown as V3;
      const deep = -(by[0] * d[0] + by[1] * d[1] + by[2] * d[2]);
      return deep > -5 && deep < long + 5 && Math.hypot(...by.map((x, k) => x + deep * d[k]!)) < 0.1;
    }));
  }
  const [u, v] = acrossOf(d);
  // Wide enough for the free hole round a screw.
  const r = a.thick / 2 + 0.6;
  /** Whether the thread comes near the box of the part at all. */
  const near = (o: V3): boolean => [0, 1, 2].every((c) => Math.max(o[c]!, o[c]! - d[c]! * long) + r > b.min[c]! && Math.min(o[c]!, o[c]! - d[c]! * long) - r < b.max[c]!);
  return a.places.some((o) => near(o) && Array.from({ length: 12 }, (_, i) => ((i + 0.5) * long) / 12).some((deep) =>
    Array.from({ length: 8 }, (_, i) => ((i + 0.37) * Math.PI) / 4).filter((w) => b.has([0, 1, 2].map((c) => o[c]! - d[c]! * deep + r * (u[c]! * Math.cos(w) + v[c]! * Math.sin(w))) as unknown as V3)).length >= 5));
}

/** Parts this near to each other hold each other, or will when the screw between them is tight (mm). */
const HOLDS = 1;
const FIELD = 24;

/** Whether two parts touch somewhere along the third axis. */
const meets = (a: Solid, b: Solid, field = FIELD): boolean => once(a, b, `meets ${field}`, () => meetsNow(a, b, field));

function meetsNow(a: Solid, b: Solid, field: number): boolean {
  if ([0, 1, 2].some((k) => Math.max(a.min[k]!, b.min[k]!) - Math.min(a.max[k]!, b.max[k]!) > HOLDS)) return false;
  const lo = [0, 1].map((k) => Math.max(a.min[k]!, b.min[k]!));
  const hi = [0, 1].map((k) => Math.min(a.max[k]!, b.max[k]!));
  if (lo.some((x, k) => hi[k]! <= x)) return false;
  for (let i = 0; i < field; i++) for (let j = 0; j < field; j++) {
    const [x, y] = [i, j].map((n, k) => lo[k]! + ((n + 0.5) / field) * (hi[k]! - lo[k]!)) as [number, number];
    const p = a.crossings(x, y);
    if (p.length < 2) continue;
    const q = b.crossings(x, y);
    for (let m = 0; m + 1 < p.length; m += 2) for (let n = 0; n + 1 < q.length; n += 2) if (Math.max(p[m]!, q[n]!) - Math.min(p[m + 1]!, q[n + 1]!) <= HOLDS) return true;
  }
  return false;
}

/** Whether two parts touch somewhere, as they lie along X, Y or Z. A finer `field` also finds a narrow rim, and takes longer. */
export const touches = (a: Solid, b: Solid, field = FIELD): boolean => [0, 1, 2].some((k) => meets(alongAxis(a, k), alongAxis(b, k), field));

/** What two parts may be in each other on purpose. */
export interface Meant {
  /** An insert and the part it is melted into. */
  readonly melted: (a: string, b: string) => boolean;
  /** How deep (mm): the thread of a screw in any part, an insert only in the part that holds it. */
  readonly bite: (a: string, b: string) => number;
}

export function meantOverlaps(solids: ReadonlyMap<string, Solid>, hints: ReadonlyMap<string, PartHint>): Meant {
  const known = new Map<string, boolean>();
  const into = (a: string, b: string): boolean => {
    const h = hints.get(a);
    if (!h?.melts || !h.facing) return false;
    const key = `${a} ${b}`;
    const s = solids.get(b);
    // A part that is hidden is not looked at.
    if (!known.has(key)) known.set(key, !s || (!hints.get(b)?.places && holds(s, h)));
    return known.get(key)!;
  };
  const one = (a: string, b: string): number => { const h = hints.get(a); return h?.bite === undefined || (h.melts && !into(a, b)) ? 0 : h.bite; };
  return { melted: (a, b) => into(a, b) || into(b, a), bite: (a, b) => Math.max(one(a, b), one(b, a)) };
}

/** A line to leave along, one way or the other. */
interface Go {
  readonly line: number;
  readonly s: 1 | -1;
  readonly way: Way;
  readonly dir: V3;
}

const volumeOf = (s: Solid): number => s.size[0] * s.size[1] * s.size[2];

/** The parts in the order of putting them together, with their places in the exploded view. */
export function takeApart(solids: ReadonlyMap<string, Solid>, hints: ReadonlyMap<string, PartHint> = new Map()): FitStep[] {
  const bends = [...solids].filter(([id]) => hints.get(id)?.bends);
  if (bends.length === 0) return takeApartStiff(solids, hints);
  const stiff = new Map([...solids].filter(([id]) => !hints.get(id)?.bends));
  const steps = bends.reduce((all, [id]) => closedLater(all, hints.get(id)!, stiff, hints), takeApartStiff(stiff, hints));
  // The cables hang over the highest part of the exploded view, as they lie to each other.
  const top = Math.max(...steps.map((s) => stiff.get(s.body)!.max[2]! + s.offset[2]), ...(steps.length === 0 ? [0] : []));
  const low = Math.min(...bends.map(([, s]) => s.min[2]!));
  const up = steps.length === 0 ? 0 : Math.max(0, top - low) + 10;
  const group = new Map(steps.map((s) => [s.body, s.group]));
  const at = new Map(steps.map((s, i) => [s.body, i]));
  /** The parts that are put together apart from the rest and have this one in them, from the inside out; the whole is undefined. */
  const within = (id: string): (string | undefined)[] => {
    const out: (string | undefined)[] = steps[at.get(id)!]!.carries ? [id] : [];
    for (let g = group.get(id); g !== undefined; g = group.get(g)) out.push(g);
    return [...out, undefined];
  };
  const laid = bends.map(([body]) => {
    const cable: FitStep = { body, out: 'Z', offset: [0, 0, up], bends: true };
    const joins = (hints.get(body)?.ends ?? []).flatMap((p) => partAt(p, stiff) ?? []).map((id) => ({ id, within: within(id) }));
    // One that joins nothing goes in at the end. The first part stays the first.
    if (joins.length === 0) return { cable, after: steps.length - 1 };
    const both = joins[0]!.within.find((g) => joins.every((j) => j.within.includes(g)));
    // What each end is on, as one piece of the assembly that both ends are in.
    const pieces = joins.map((j) => {
      const k = j.within.indexOf(both);
      const whole = k > 0 ? j.within[k - 1]! : undefined;
      return { step: at.get(whole ?? j.id)!, whole };
    });
    const last = pieces.reduce((a, b) => (b.step > a.step ? b : a));
    const own = both === undefined ? cable : { ...cable, group: both };
    return last.whole === undefined || last.step === 0 ? { cable: own, after: last.whole === undefined && last.step === at.get(both ?? '') ? last.step - 1 : last.step } : { cable: { ...own, before: last.whole }, after: last.step - 1 };
  });
  const cables = (step: number): FitStep[] => laid.flatMap((l) => (l.after === step ? [l.cable] : []));
  return steps.flatMap((s, i) => [s.carries ? { ...s, carries: [...s.carries, ...laid.flatMap((l) => (l.cable.group === s.body ? [l.cable.body] : []))] } : s, ...cables(i)]);
}

/** Room to lift a cable out of where it lies, looked for this far (mm) and in this many ways round it. */
const LIFT = 6;
const ROUND = 12;

/** Whether no way sideways lets a cable out at one place along it. `d` is the way it runs there. */
function shutIn(p: V3, d: V3, across: number, parts: readonly Solid[]): boolean {
  const [u, v] = acrossOf(d);
  return Array.from({ length: ROUND }, (_, i) => ((i + 0.37) * 2 * Math.PI) / ROUND).every((w) => {
    const out = [0, 1, 2].map((c) => u[c]! * Math.cos(w) + v[c]! * Math.sin(w));
    return Array.from({ length: LIFT * 2 }, (_, i) => across / 2 + 0.3 + i / 2).some((r) => {
      const at = p.map((x, c) => x + r * out[c]!) as unknown as V3;
      return parts.some((s) => at.every((x, c) => x > s.min[c]! && x < s.max[c]!) && s.has(at));
    });
  });
}

/**
 * The steps, with a part that closes over a cable moved to after that cable. A cable goes in when the parts at both its ends are in, so
 * a clamp that came before the last of them would be shut on an empty groove. Its screws go along. A part that has a hole for the cable
 * stays where it is: the cable is put through.
 */
function closedLater(steps: readonly FitStep[], cable: PartHint, solids: ReadonlyMap<string, Solid>, hints: ReadonlyMap<string, PartHint>): FitStep[] {
  const { run, ends = [] } = cable;
  const whole = (id: string): string => { const g = steps.find((s) => s.body === id)?.group; return g === undefined ? id : whole(g); };
  const joined = new Set(ends.flatMap((p) => partAt(p, solids) ?? []).map(whole));
  const last = Math.max(-1, ...[...joined].map((id) => steps.findIndex((s) => s.body === id)));
  if (!run || last < 2) return [...steps];
  const before = steps.slice(0, last + 1);
  const solid = (s: FitStep): Solid => solids.get(s.body)!;
  const places = run.way.slice(1, -1).map((p, i) => ({ p, d: unit(run.way[i + 2]!.map((x, k) => x - run.way[i]![k]!) as unknown as V3) }));
  const closes = (s: FitStep): boolean => {
    const own = solid(s);
    const others = before.filter((x) => x !== s).map(solid);
    return places.some(({ p, d }) => p.every((x, k) => x > own.min[k]! - LIFT && x < own.max[k]! + LIFT) && shutIn(p, d, run.across, [...others, own]) && !shutIn(p, d, run.across, others) && !shutIn(p, d, run.across, [own]));
  };
  const clamp = before.slice(1).find((s) => s.out && !s.dir && !s.last && !s.group && !s.carries && !joined.has(s.body) && !hints.get(s.body)?.thick && closes(s));
  if (!clamp) return [...steps];
  // What is in the way of the clamp when it comes out again is put on after it, so it waits too.
  const wait: FitStep[] = [clamp];
  const meant = meantOverlaps(solids, hints);
  for (const s of before.slice(before.indexOf(clamp) + 1)) {
    if (s.group !== undefined || !wait.some((w) => !w.out || w.dir || !canLeave(solid(w), solid(s), w.out, meant.bite(w.body, s.body)))) continue;
    if (joined.has(s.body) || s.carries) return [...steps];
    wait.push(s);
  }
  return [...before.filter((s) => !wait.includes(s)), ...wait, ...steps.slice(last + 1)];
}

/** The part a cable is joined to at `p`: of those whose box is there, the smallest, for a case has all the others in its box. */
function partAt(p: V3, solids: ReadonlyMap<string, Solid>): string | undefined {
  const near = [...solids].filter(([, s]) => p.every((x, k) => x > s.min[k]! - CLOSE && x < s.max[k]! + CLOSE));
  const box = (s: Solid): number => s.size.reduce((n, x) => n * x, 1);
  return near.sort(([, a], [, b]) => box(a) - box(b))[0]?.[0];
}
/** An end this near to a part is at that part (mm). */
const CLOSE = 1.5;

function takeApartStiff(solids: ReadonlyMap<string, Solid>, hints: ReadonlyMap<string, PartHint>): FitStep[] {
  const ids = [...solids.keys()];
  if (ids.length < 2) return ids.map((body) => ({ body, offset: [0, 0, 0] }));
  // The three axes, and after them each slanted line that some part may leave along.
  const lines: { readonly dir: V3; readonly turn: (p: V3) => V3 }[] = TURN.map((turn, k) => ({ dir: [0, 1, 2].map((i) => (i === k ? 1 : 0)) as unknown as V3, turn }));
  const both = (d: V3): Go[] => {
    let line = lines.findIndex((l) => Math.abs(l.dir[0] * d[0] + l.dir[1] * d[1] + l.dir[2] * d[2]) > 1 - 1e-6);
    if (line < 0) {
      const [u, v] = acrossOf(d);
      const along = (a: V3, p: V3): number => a[0] * p[0] + a[1] * p[1] + a[2] * p[2];
      line = lines.push({ dir: d, turn: (p) => [along(u, p), along(v, p), along(d, p)] }) - 1;
    }
    const l = lines[line]!.dir;
    const back = l.map((x) => (x === 0 ? 0 : -x)) as unknown as V3;
    return [{ line, s: 1, way: nearestWay(l), dir: l }, { line, s: -1, way: nearestWay(back), dir: back }];
  };
  const straight: readonly Go[] = WAYS.map((w) => ({ line: w.k, s: w.s, way: w.way, dir: dirOf(w.way) }));
  const goes = new Map<string, readonly Go[]>();
  /** The ways a part is tried in: the axes and the way it faces, and when asked, square to its own flat faces. */
  const waysOf = (id: string, slanted: boolean): readonly Go[] => {
    const key = `${id} ${slanted}`;
    let r = goes.get(key);
    if (!r) {
      const own = [...(hints.get(id)?.dir ? [hints.get(id)!.dir!] : []), ...(slanted ? solids.get(id)!.flats() : [])].filter((d) => !isAxis(d));
      goes.set(key, (r = [...straight, ...own.flatMap(both)].filter((g, i, a) => a.findIndex((x) => x.line === g.line && x.s === g.s) === i)));
    }
    return r;
  };
  const turned = new Map<string, Solid>();
  const inLine = (id: string, line: number): Solid => {
    const key = `${id} ${line}`;
    let r = turned.get(key);
    if (!r) turned.set(key, (r = line < 3 ? alongAxis(solids.get(id)!, line) : solids.get(id)!.seen(`along ${lines[line]!.dir.join()}`, lines[line]!.turn)));
    return r;
  };
  const known = new Map<string, Pass>();
  const meant = meantOverlaps(solids, hints);
  /** Along its rack a gear turns, and its teeth go past the others. Both parts give half of the depth. */
  const rolling = (a: string, b: string, line: number): number => {
    const r = [[a, b], [b, a]].flatMap(([x, y]) => (hints.get(x!)?.rolls?.on === y ? [hints.get(x!)!.rolls!] : []))[0];
    return r && Math.abs(lines[line]!.dir.reduce((k, x, i) => k + x * r.dir[i]!, 0)) > 1 - 1e-6 ? r.deep / 2 + SKIN : 0;
  };
  const pass = (a: string, b: string, line: number): Pass => {
    const key = `${a} ${b} ${line}`;
    let r = known.get(key);
    if (!r) known.set(key, (r = passes(inLine(a, line), inLine(b, line), SKIN + meant.bite(a, b) + rolling(a, b, line))));
    return r;
  };
  const all = { min: [0, 1, 2].map((k) => Math.min(...ids.map((i) => solids.get(i)!.min[k]!))), max: [0, 1, 2].map((k) => Math.max(...ids.map((i) => solids.get(i)!.max[k]!))) };
  const gap = Math.max(5, 0.1 * Math.hypot(...all.max.map((x, k) => x - all.min[k]!)));

  /** How far a part has to go to be past the others. */
  const travel = (id: string, others: readonly string[], g: Go): number => {
    const s = inLine(id, g.line);
    return Math.max(0, ...others.map((o) => (g.s > 0 ? inLine(o, g.line).max[2] - s.min[2] : s.max[2] - inLine(o, g.line).min[2])));
  };

  // Bought parts first, then small ones, so that what is left at the end is the part all others go on.
  const rank = (id: string): number => (hints.get(id)?.still ? -1 : (hints.get(id)?.last ?? 0));
  const left = [...ids].sort((a, b) => rank(b) - rank(a) || volumeOf(solids.get(a)!) - volumeOf(solids.get(b)!));
  /** What a part runs into first, each way. */
  const inWay = (id: string, others: readonly string[]): InWay[] => WAYS.flatMap((w) => {
    const hits = others.flatMap((body) => {
      const at = pass(id, body, w.k)[w.s > 0 ? 'atUp' : 'atDown'];
      return at ? [{ way: w.way, body, at: BACK[w.k]!(at) }] : [];
    });
    return hits.sort((a, b) => w.s * (a.at[w.k] - b.at[w.k])).slice(0, 1);
  });

  const rooms = new Map<string, { readonly up: number; readonly down: number }>();
  const room = (a: string, b: string, line: number): { readonly up: number; readonly down: number } => {
    const key = `${a} ${b} ${line}`;
    let r = rooms.get(key);
    if (!r) rooms.set(key, (r = roomTo(inLine(a, line), inLine(b, line), SKIN + meant.bite(a, b))));
    return r;
  };
  /** For a part that no straight way lets out: a short move into free room, and from there a straight way. */
  const twoMoves = (id: string, others: readonly string[]): { readonly way: Go; readonly leg: V3 } | undefined => {
    const ways = waysOf(id, true);
    const long = Math.hypot(...solids.get(id)!.size);
    // The way it faces first: that is how a part is pushed into its hole.
    for (const g of [...ways].sort((a, b) => Number(isAxis(a.dir)) - Number(isAxis(b.dir)))) {
      const far = Math.min(long, ...others.map((o) => room(id, o, g.line)[g.s > 0 ? 'up' : 'down']));
      if (far < 1) continue;
      for (const share of [0.35, 0.7, 0.98]) {
        const leg = g.dir.map((x) => x * far * share) as unknown as V3;
        for (const way of ways) {
          if (way.line === g.line) continue;
          const by = lines[way.line]!.turn(leg);
          const here = inLine(id, way.line);
          let there: Solid | undefined;
          const free = (o: string): boolean => {
            const [other, skin] = [inLine(o, way.line), SKIN + meant.bite(id, o)];
            return once(here, other, `passes ${skin} from ${by.join()}`, () => passesNow((there ??= here.moved((p) => [p[0] + by[0], p[1] + by[1], p[2] + by[2]])), other, skin))[way.s > 0 ? 'up' : 'down'];
          };
          if (others.every(free)) return { way, leg };
        }
      }
    }
    return undefined;
  };

  /**
   * Parts that screws hold together, and nothing holds to the rest, such as a lid and the board on it. They come off as one when they
   * can, with a way out that is free for each of them. The part that all others go on is in none. When `firm`, nothing may be left in
   * the air, and a part with only its inserts will do: they are melted in while it is still in the hand.
   */
  const together = (firm = false): (typeof outOrder)[number] | undefined => {
    const sets = new Map(left.map((x) => [x, new Set([x])]));
    const join = (a: string, b: string): void => {
      const [p, q] = [sets.get(a)!, sets.get(b)!];
      if (p === q) return;
      for (const x of q) sets.set(x, p.add(x));
    };
    for (const a of left) for (const b of left) if (a !== b && (meant.melted(a, b) || screwedTo(a, b))) join(a, b);
    for (const set of new Set(sets.values())) {
      if (set.size < 2 || set.has(left.at(-1)!) || ![...set].some((x) => hints.get(x)?.thick || (firm && hints.get(x)?.melts)) || [...set].filter((x) => !hints.get(x)?.facing).length === 0 || (firm && !holdsWithout([...set]))) continue;
      const others = left.filter((x) => !set.has(x));
      const way = straight.filter((g) => [...set].every((x) => others.every((o) => pass(x, o, g.line)[g.s > 0 ? 'up' : 'down'])))
        .map((g) => ({ g, far: Math.max(...[...set].map((x) => travel(x, others, g))) })).sort((a, b) => a.far - b.far)[0]?.g;
      if (!way) continue;
      const inside = takeApartStiff(new Map([...solids].filter(([x]) => set.has(x))), hints);
      return { id: inside[0]!.body, way, inside };
    }
    return undefined;
  };

  const bitten = new Map<string, boolean>();
  const screwedTo = (a: string, b: string): boolean => {
    const key = `${a} ${b}`;
    if (!bitten.has(key)) bitten.set(key, screwed(hints.get(a), b, solids, hints));
    return bitten.get(key)!;
  };

  /** What each part touches. */
  const touching = new Map<string, ReadonlySet<string>>();
  const touched = (a: string): ReadonlySet<string> => {
    let r = touching.get(a);
    if (!r) touching.set(a, (r = new Set(ids.filter((b) => b !== a && (a < b ? touches(solids.get(a)!, solids.get(b)!) : touches(solids.get(b)!, solids.get(a)!))))));
    return r;
  };
  /** In how many pieces these parts lie, when what touches is one piece. */
  const piecesOf = (of: readonly string[]): number => {
    const open = new Set(of);
    let k = 0;
    for (; open.size > 0; k++) {
      const next = [[...open][0]!];
      open.delete(next[0]!);
      for (let a = next.pop(); a !== undefined; a = next.pop()) for (const b of touched(a)) if (open.delete(b)) next.push(b);
    }
    return k;
  };
  /** Whether nothing is left hanging in the air when these parts come off. */
  const holdsWithout = (ids: readonly string[]): boolean => {
    if (whole.of !== left.length) whole = { of: left.length, pieces: piecesOf(left) };
    return piecesOf(left.filter((x) => !ids.includes(x))) <= whole.pieces;
  };
  /** In how many pieces all that is left lies. Parts only ever leave, so their number says which they are. */
  let whole = { of: -1, pieces: 0 };

  const outOrder: { readonly id: string; readonly inside?: readonly FitStep[]; readonly way?: Go; readonly leg?: V3; readonly stuck?: true; readonly inWay?: readonly InWay[] }[] = [];
  while (left.length > 1) {
    let next: (typeof outOrder)[number] | undefined;
    // A bought part comes off the way it faces. Only when none can, other ways are tried: straight, turning as a gear does, at a slant, and in two moves.
    // Inserts stay in their part until all that can come off has: they are melted in first.
    const melts = left.filter((x) => hints.get(x)?.melts);
    const free = left.filter((x) => !melts.includes(x) && !melts.some((m) => meant.melted(m, x)));
    // The part that all others go on stays the last one to look at.
    const late = (x: string): number => (x === left.at(-1) ? 2 : hints.get(x)?.bought ? 1 : 0);
    const loose = [...free].sort((a, b) => late(a) - late(b));
    const rest = left.filter((x) => !loose.includes(x) && !melts.includes(x));
    type Try = { readonly id: string; readonly asFaced?: true; readonly turning?: true; readonly slanted?: true };
    const slide = ({ id, asFaced, turning, slanted }: Try): (typeof outOrder)[number] | undefined => {
      const others = left.filter((x) => x !== id && !(turning && hints.get(id)!.runsWith!.includes(x)));
      const hint = hints.get(id);
      const faces = hint?.dir ?? (hint?.facing ? dirOf(hint.facing) : undefined);
      const free = waysOf(id, slanted ?? false).filter((g) => others.every((o) => pass(id, o, g.line)[g.s > 0 ? 'up' : 'down']));
      const way = (faces && free.find((g) => g.dir.every((x, k) => Math.abs(x - faces[k]!) < 1e-3))) ?? (asFaced ? undefined : free.sort((a, b) => travel(id, others, a) - travel(id, others, b))[0]);
      return way && { id, way };
    };
    const inTwo = (id: string): (typeof outOrder)[number] | undefined => {
      const found = twoMoves(id, left.filter((x) => x !== id));
      return found && { id, ...found };
    };
    const first = <T>(of: readonly T[], look: (x: T) => (typeof outOrder)[number] | undefined): void => {
      for (const x of of) if (!next) next = look(x);
    };
    const faced = left.filter((x) => hints.get(x)?.facing && !melts.includes(x));
    // First what leaves the rest in one piece: a finger goes on after the arm that holds it, also when it could be there before.
    const firm = (t: Try): (typeof outOrder)[number] | undefined => (t.id !== left.at(-1) && holdsWithout([t.id]) ? slide(t) : undefined);
    first(faced, (id) => firm({ id, asFaced: true }));
    next ??= together(true);
    // A part stays while a screw is in it, also when the drawn thread would let it go.
    first(loose.filter((x) => !left.some((o) => o !== x && hints.get(o)?.thick && screwedTo(o, x))), (id) => firm({ id }));
    first(left.filter((x) => hints.get(x)?.runsWith), (id) => firm({ id, turning: true }));
    first(faced, (id) => slide({ id, asFaced: true }));
    // No screw can be reached now: what is screwed together inside comes out as one.
    next ??= together();
    first(loose, (id) => slide({ id }));
    first(left.filter((x) => hints.get(x)?.runsWith), (id) => slide({ id, turning: true }));
    first(loose, (id) => slide({ id, slanted: true }));
    first(loose, inTwo);
    // An insert is pressed in the way it faces, and only when that is shut it is looked at like any other part.
    first(melts, (id) => slide({ id, asFaced: true }));
    first([...melts, ...rest], (id) => slide({ id }));
    first([...melts, ...rest], (id) => slide({ id, slanted: true }));
    first([...melts, ...rest], inTwo);
    next ??= { id: left[0]!, stuck: true, inWay: inWay(left[0]!, left.slice(1)) };
    // Only the part that stands could move: it stays, and the others come out of it the other way. They were put together on the table first.
    const others = left.slice(0, -1);
    if (next.id === left.at(-1) && next.way && !next.leg && others.length > 1 && piecesOf(others) === 1) {
      const { line, s, dir } = next.way;
      const back = dir.map((x) => (x === 0 ? 0 : -x)) as unknown as V3;
      const inside = takeApartStiff(new Map([...solids].filter(([x]) => others.includes(x))), hints);
      next = { id: inside[0]!.body, way: { line, s: s > 0 ? -1 : 1, way: nearestWay(back), dir: back }, inside };
    }
    outOrder.push(next);
    const gone = new Set(next.inside?.map((x) => x.body) ?? [next.id]);
    left.splice(0, left.length, ...left.filter((x) => !gone.has(x)));
  }

  const steps: FitStep[] = [{ body: left[0]!, offset: [0, 0, 0] }];
  const boxOf = (id: string, offset: V3): { min: number[]; max: number[] } => ({ min: solids.get(id)!.min.map((x, k) => x + offset[k]!), max: solids.get(id)!.max.map((x, k) => x + offset[k]!) });
  for (const { id, way, leg, stuck, inWay: blocked, inside } of outOrder.reverse()) {
    const own = solids.get(id)!;
    /** How much of the box of this part lies in the box of another, with some room around it. */
    const shared = (o: string): number => {
      const s = solids.get(o)!;
      return [0, 1, 2].reduce((v, k) => v * Math.max(0, Math.min(own.max[k]!, s.max[k]!) - Math.max(own.min[k]!, s.min[k]!) + 1), 1);
    };
    const host = steps.map((s) => ({ s, much: shared(s.body) })).reduce((a, b) => (b.much > a.much ? b : a));
    const from = host.much > 0 ? host.s.offset : ([0, 0, 0] as V3);
    if (!way) {
      steps.push({ body: id, offset: from, on: host.s.body, ...(stuck ? { stuck, inWay: blocked ?? [] } : {}) });
      continue;
    }
    const start = leg ? (from.map((x, k) => x + leg[k]!) as unknown as V3) : from;
    const placed = steps.map((s) => boxOf(s.body, s.offset));
    const by = Math.max(...(inside ?? [{ body: id, offset: [0, 0, 0] as V3 }]).map((x) => clearBy(boxOf(x.body, start.map((s, k) => s + x.offset[k]!) as unknown as V3), way.dir, placed, gap)));
    const offset = start.map((x, k) => x + way.dir[k]! * by) as unknown as V3;
    // How far a part reaches the way this one leaves. One that reaches past it, such as the bolt for its nut, does not carry it.
    const reach = (o: string): number => (way.s > 0 ? inLine(o, way.line).max[2] : -inLine(o, way.line).min[2]);
    const mine = inLine(id, way.line);
    const under = steps.map((s) => s.body).filter((o) => {
      const s = inLine(o, way.line);
      return shared(o) > 0 && reach(o) <= reach(id) + SKIN && [0, 1].every((k) => Math.min(mine.max[k]!, s.max[k]!) - Math.max(mine.min[k]!, s.min[k]!) > 2 * SKIN);
    });
    const over = under.length > 0 ? under.reduce((a, b) => (reach(b) > reach(a) ? b : a)) : host.s.body;
    for (const x of inside?.slice(1) ?? []) steps.push({ ...x, offset: x.offset.map((o, k) => o + offset[k]!) as unknown as V3, group: x.group ?? id });
    steps.push({ body: id, out: way.way, ...(isAxis(way.dir) ? {} : { dir: way.dir }), ...(leg ? { last: leg.map((x) => 0 - x) as unknown as V3 } : {}), offset, on: host.s.body, ...(over === host.s.body ? {} : { over }), ...(inside ? { carries: inside.slice(1).map((x) => x.body) } : {}) });
  }
  return steps;
}

/**
 * The steps with the places that were given by hand. What lies over a moved part goes along with it, unless it has a place of its own.
 */
export function arranged(steps: readonly FitStep[], byHand: ReadonlyMap<string, V3> = new Map()): readonly FitStep[] {
  if (byHand.size === 0) return steps;
  const of = new Map(steps.map((s) => [s.body, s]));
  const shift = new Map<string, V3>();
  /** How far a part went by hand, or the part it goes along with. That one can be later in the list: what a part carries comes before it. */
  const by = (s: FitStep | undefined): V3 => {
    if (!s) return [0, 0, 0];
    const known = shift.get(s.body);
    if (known) return known;
    const own = byHand.get(s.body);
    shift.set(s.body, [0, 0, 0]);
    const r = own ? (own.map((x, k) => x - s.offset[k]!) as unknown as V3) : by(of.get(s.over ?? s.on ?? ''));
    shift.set(s.body, r);
    return r;
  };
  return steps.map((s) => ({ ...s, offset: s.offset.map((x, k) => x + by(s)[k]!) as unknown as V3 }));
}

/** Where the parts stand when the view is drawn `share` (0 to 1) of the way apart. */
export function spread(steps: readonly FitStep[], share: number): Map<string, Pose> {
  return new Map(steps.map((s) => [s.body, AT_REST.map((x, i) => (i % 4 === 3 ? s.offset[(i - 3) / 4]! * share : x))]));
}
