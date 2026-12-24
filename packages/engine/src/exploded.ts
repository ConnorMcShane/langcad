// How an assembly comes apart: which part slides out first, which way, and how far to draw it from its place. Worked out from the
// shapes alone, by taking away one part at a time that nothing blocks. Read backwards, it is the order to put the parts together.

import { AT_REST, type Pose } from './moving';
import { Solid, type V3 } from './solid';

export type Way = 'X' | '-X' | 'Y' | '-Y' | 'Z' | '-Z';

export interface PartHint {
  /** A screw, nut, washer or bearing: it goes on last, and comes off the way it faces. */
  readonly facing?: Way;
  /** Of the bought parts, the highest goes on last. */
  readonly last?: number;
  /** The part that stands still and holds the others: the first one. */
  readonly still?: true;
  /** How deep the thread of a screw may cut into the parts it holds (mm). */
  readonly bite?: number;
  /** An insert that is melted into the part round it: how long and how wide it is (mm). It goes in before anything goes on that part. */
  readonly melts?: { readonly long: number; readonly across: number };
  /** The gears it runs with. Slanted teeth go into each other when a part turns on its way in. */
  readonly runsWith?: readonly string[];
  /** Where each one of them sits. */
  readonly places?: readonly V3[];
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
  /** Where the exploded view draws it, from its own place (mm). */
  readonly offset: V3;
  /** The part it sits on or in. */
  readonly on?: string;
  /** The outermost part it lies over on its way out, such as the upper of two plates for their bolt. It goes along when that one is moved. */
  readonly over?: string;
  /** Nothing lets it slide out along X, Y or Z while the parts before it are there. */
  readonly stuck?: true;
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
function passes(a: Solid, b: Solid, skin: number): Pass {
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
          const blocksUp = up && q[n + 1]! > p[m]! + 2 * skin;
          const blocksDown = down && q[n]! < p[m + 1]! - 2 * skin;
          if (!blocksUp && !blocksDown) continue;
          if (!deep(a, x, y, (p[m]! + p[m + 1]!) / 2) || !deep(b, x, y, (q[n]! + q[n + 1]!) / 2)) continue;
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

/** Whether one part can slide away past another. `bite` is how deep the thread of a screw may cut into the other (mm). */
export function canLeave(a: Solid, b: Solid, way: Way, bite = 0): boolean {
  const { k, s } = WAYS.find((w) => w.way === way)!;
  return passes(a.moved(TURN[k]!), b.moved(TURN[k]!), SKIN + bite)[s > 0 ? 'up' : 'down'];
}

/** How far a part goes to be drawn clear of the others, with a gap. Others that it does not pass do not count. */
export function clearBy(here: Box, way: Way, others: readonly Box[], gap: number): number {
  const { k: axis, s } = WAYS.find((w) => w.way === way)!;
  return others.reduce((by, b) => {
    if ([0, 1, 2].some((k) => k !== axis && (here.max[k]! <= b.min[k]! || here.min[k]! >= b.max[k]!))) return by;
    return Math.max(by, gap + (s > 0 ? b.max[axis]! - here.min[axis]! : here.max[axis]! - b.min[axis]!));
  }, gap);
}

/** The way as a direction. */
export function dirOf(way: Way): V3 {
  const { k, s } = WAYS.find((w) => w.way === way)!;
  return [0, 1, 2].map((i) => (i === k ? s : 0)) as unknown as V3;
}

/** Whether `b` is the part that an insert `a` is melted into: there is plastic round its middle. */
function holds(b: Solid, a: PartHint): boolean {
  const k = 'XYZ'.indexOf(a.facing!.slice(-1));
  const deep = ((a.facing!.startsWith('-') ? 1 : -1) * a.melts!.long) / 2;
  const r = a.melts!.across / 2 + 0.3;
  return (a.places ?? []).some((o) => Array.from({ length: 8 }, (_, i) => ((i + 0.37) * Math.PI) / 4).some((w) => b.has([0, 1, 2].map((c) => o[c]! + (c === k ? deep : c === (k + 1) % 3 ? r * Math.cos(w) : r * Math.sin(w))) as unknown as V3)));
}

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

const volumeOf = (s: Solid): number => s.size[0] * s.size[1] * s.size[2];

/** The parts in the order of putting them together, with their places in the exploded view. */
export function takeApart(solids: ReadonlyMap<string, Solid>, hints: ReadonlyMap<string, PartHint> = new Map()): FitStep[] {
  const ids = [...solids.keys()];
  if (ids.length < 2) return ids.map((body) => ({ body, offset: [0, 0, 0] }));
  const turned = new Map(ids.map((id) => [id, TURN.map((t) => solids.get(id)!.moved(t))]));
  const known = new Map<string, Pass>();
  const meant = meantOverlaps(solids, hints);
  const pass = (a: string, b: string, k: number): Pass => {
    const key = `${a} ${b} ${k}`;
    let r = known.get(key);
    if (!r) known.set(key, (r = passes(turned.get(a)![k]!, turned.get(b)![k]!, SKIN + meant.bite(a, b))));
    return r;
  };
  const all = { min: [0, 1, 2].map((k) => Math.min(...ids.map((i) => solids.get(i)!.min[k]!))), max: [0, 1, 2].map((k) => Math.max(...ids.map((i) => solids.get(i)!.max[k]!))) };
  const gap = Math.max(5, 0.1 * Math.hypot(...all.max.map((x, k) => x - all.min[k]!)));

  /** How far a part has to go to be past the others. */
  const travel = (id: string, others: readonly string[], w: (typeof WAYS)[number]): number => {
    const s = solids.get(id)!;
    return Math.max(0, ...others.map((o) => (w.s > 0 ? solids.get(o)!.max[w.k]! - s.min[w.k]! : s.max[w.k]! - solids.get(o)!.min[w.k]!)));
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

  const outOrder: { readonly id: string; readonly way?: (typeof WAYS)[number]; readonly stuck?: true; readonly inWay?: readonly InWay[] }[] = [];
  while (left.length > 1) {
    let next: (typeof outOrder)[number] | undefined;
    // A bought part comes off the way it faces. Only when none can, other ways are tried, and last of all a gear that turns on its way.
    // Inserts stay in their part until all that can come off has: they are melted in first.
    const melts = left.filter((x) => hints.get(x)?.melts);
    const loose = left.filter((x) => !melts.includes(x) && !melts.some((m) => meant.melted(m, x)));
    const tries = [...left.filter((x) => hints.get(x)?.facing && !melts.includes(x)).map((id) => ({ id, asFaced: true, turning: false })), ...[...loose, ...melts, ...left.filter((x) => !loose.includes(x) && !melts.includes(x))].map((id) => ({ id, asFaced: false, turning: false })), ...left.map((id) => ({ id, asFaced: false, turning: false })), ...left.filter((x) => hints.get(x)?.runsWith).map((id) => ({ id, asFaced: false, turning: true }))];
    for (const { id, asFaced, turning } of tries) {
      const others = left.filter((x) => x !== id && !(turning && hints.get(id)!.runsWith!.includes(x)));
      const facing = hints.get(id)?.facing;
      const free = WAYS.filter((w) => others.every((o) => pass(id, o, w.k)[w.s > 0 ? 'up' : 'down']));
      const way = free.find((w) => w.way === facing) ?? (asFaced ? undefined : free.sort((a, b) => travel(id, others, a) - travel(id, others, b))[0]);
      if (way) {
        next = { id, way };
        break;
      }
    }
    next ??= { id: left[0]!, stuck: true, inWay: inWay(left[0]!, left.slice(1)) };
    outOrder.push(next);
    left.splice(left.indexOf(next.id), 1);
  }

  const steps: FitStep[] = [{ body: left[0]!, offset: [0, 0, 0] }];
  const boxOf = (id: string, offset: V3): { min: number[]; max: number[] } => ({ min: solids.get(id)!.min.map((x, k) => x + offset[k]!), max: solids.get(id)!.max.map((x, k) => x + offset[k]!) });
  for (const { id, way, stuck, inWay: blocked } of outOrder.reverse()) {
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
    const here = boxOf(id, from);
    const by = clearBy(here, way.way, steps.map((s) => boxOf(s.body, s.offset)), gap);
    const offset = from.map((x, k) => (k === way.k ? x + way.s * by : x)) as unknown as V3;
    // How far a part reaches the way this one leaves. One that reaches past it, such as the bolt for its nut, does not carry it.
    const reach = (s: Solid): number => (way.s > 0 ? s.max[way.k]! : -s.min[way.k]!);
    const under = steps.map((s) => s.body).filter((o) => {
      const s = solids.get(o)!;
      return shared(o) > 0 && reach(s) <= reach(own) + SKIN && [0, 1, 2].every((k) => k === way.k || Math.min(own.max[k]!, s.max[k]!) - Math.max(own.min[k]!, s.min[k]!) > 2 * SKIN);
    });
    const over = under.length > 0 ? under.reduce((a, b) => (reach(solids.get(b)!) > reach(solids.get(a)!) ? b : a)) : host.s.body;
    steps.push({ body: id, out: way.way, offset, on: host.s.body, ...(over === host.s.body ? {} : { over }) });
  }
  return steps;
}

/**
 * The steps with the places that were given by hand. What lies over a moved part goes along with it, unless it has a place of its own.
 */
export function arranged(steps: readonly FitStep[], byHand: ReadonlyMap<string, V3> = new Map()): readonly FitStep[] {
  if (byHand.size === 0) return steps;
  const shift = new Map<string, V3>();
  return steps.map((s) => {
    const own = byHand.get(s.body);
    const by = own ? (own.map((x, k) => x - s.offset[k]!) as unknown as V3) : (shift.get(s.over ?? s.on ?? '') ?? [0, 0, 0]);
    shift.set(s.body, by);
    return { ...s, offset: s.offset.map((x, k) => x + by[k]!) as unknown as V3 };
  });
}

/** Where the parts stand when the view is drawn `share` (0 to 1) of the way apart. */
export function spread(steps: readonly FitStep[], share: number): Map<string, Pose> {
  return new Map(steps.map((s) => [s.body, AT_REST.map((x, i) => (i % 4 === 3 ? s.offset[(i - 3) / 4]! * share : x))]));
}
