// What an assembly is made of: the parts to make and the parts to buy, and what is known of each before its shape is looked at.

import { beltsOf, cableRoute, EASY_BEND, evaluateSource, gramsOf, isoMetricHole, METRIC_SETS, MOTORS, seatsOn, shopName, THREADED_INSERTS, writesBody, type CableFeature, type ModelDocument, type RegenResult } from '@cad/document';
import { placesAlong } from './cable-way';
import { dirOf, nearestWay, type PartHint } from './exploded';
import { FASTENERS, type SeenAs } from './looks';
import type { Mechanism } from './moving';
import type { V3 } from './solid';

export interface PartLine {
  readonly id: string;
  readonly count: number;
  readonly name: string;
  readonly get: 'make' | 'buy';
  /** What it is made of, and what all of them weigh in grams, printed parts as if solid. Only when it is known. */
  readonly material?: string;
  readonly grams?: number;
  /** A cable: how long it is (mm), and what its ends are joined to when the program says so. */
  readonly wire?: { readonly name: string; readonly long?: number; readonly pins?: readonly [string, string] };
  /** The bodies it counts, and how many each one holds. */
  readonly bodies: readonly { readonly id: string; readonly count: number }[];
}

/** An insert is in its part before anything is screwed to it. A nut goes on after its washer, and that after the screw. */
const LAST = { insert: 1, bearing: 1, screw: 2, washer: 3, nut: 4 } as const;

/** Reads a size as it was built, with the values the params had. */
export function valueIn(doc: ModelDocument, params: RegenResult['paramValues']): (expr: string) => number | undefined {
  const env = new Map(doc.parameters.flatMap((p) => {
    const v = params.get(p.id);
    return v ? [[p.name, v] as const] : [];
  }));
  return (expr) => {
    const v = evaluateSource(expr, env);
    return v.kind === 'num' ? v.value : undefined;
  };
}

/** Where the later moves and turns of the program take a part: a place on it, and a way it faces. */
function takenBy(doc: ModelDocument, id: string, value: (expr: string) => number | undefined): { readonly at: (p: V3) => V3; readonly dir: (d: V3) => V3 } {
  const start = doc.features.findIndex((f) => f.id === id);
  const turns: ((p: V3) => V3)[] = [];
  const all: ((p: V3) => V3)[] = [];
  for (const f of doc.features.slice(start + 1)) {
    if (f.suppressed || !('target' in f) || f.target !== id || ('copy' in f && f.copy)) continue;
    if (f.kind === 'move') {
      const by = [f.offset.x, f.offset.y, f.offset.z].map((x) => value(x.expr) ?? 0);
      all.push((p) => p.map((x, k) => x + by[k]!) as unknown as V3);
    } else if (f.kind === 'rotate' && f.axis.kind === 'originAxis') {
      const angle = value(f.angle.expr) ?? 0;
      const k = 'XYZ'.indexOf(f.axis.axis);
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      const turn = (p: V3): V3 => {
        const [u, v] = [(k + 1) % 3, (k + 2) % 3];
        const out: [number, number, number] = [p[0], p[1], p[2]];
        out[u] = c * p[u]! - s * p[v]!;
        out[v] = s * p[u]! + c * p[v]!;
        return out;
      };
      turns.push(turn);
      all.push(turn);
    }
  }
  return { at: (p) => all.reduce((x, f) => f(x), p), dir: (d) => turns.reduce((x, f) => f(x), d) };
}

/** What is known of the bought parts before their shapes are looked at. */
/** The bodies that no joint moves, not even along with another one. */
function standing(doc: ModelDocument, m: Pick<Mechanism, 'joints'>): string[] {
  const moving = new Set(m.joints.flatMap((j) => (j.kind === 'fixed' ? [] : j.kind === 'gears' ? [j.body, j.by, ...(j.gear === undefined ? [] : [j.gear])] : [j.body])));
  for (let n = -1; n !== moving.size; ) {
    n = moving.size;
    for (const j of m.joints) if (j.kind === 'fixed' && (moving.has(j.on) || moving.has(j.body))) { moving.add(j.body); moving.add(j.on); }
  }
  return doc.bodies.map((b) => b.id).filter((id) => !moving.has(id));
}

export function partHints(doc: ModelDocument, m: Pick<Mechanism, 'joints'>, params: RegenResult['paramValues'] = new Map(), sketches?: RegenResult['sketches']): Map<string, PartHint> {
  const value = params.size > 0 || doc.parameters.length === 0 ? valueIn(doc, params) : () => undefined;
  const moves = new Set(m.joints.map((j) => j.body));
  const bought = new Set(doc.features.flatMap((f) => (f.kind === 'standardPart' || f.kind === 'cable' ? [f.id] : [])));
  const named = m.joints.flatMap((j) => ('on' in j && j.on !== undefined && !moves.has(j.on) ? [j.on] : []));
  // When something moves and only a motor holds the rest, the first part is one of those that the motor stands in: what no joint moves.
  const holds = (named.some((id) => !bought.has(id)) || m.joints.every((j) => j.kind === 'fixed') ? named : standing(doc, m).filter((id) => !bought.has(id))).map((id) => [id, { still: true }] as const);
  const pairs = m.joints.flatMap((j) => (j.kind === 'gears' ? (j.rolls ? [] : j.meshes ? [j.meshes, [j.meshes[1], j.meshes[0]]] as const : [[j.gear ?? j.body, j.by], [j.by, j.gear ?? j.body]] as const) : []));
  const out = new Map<string, PartHint>([...holds, ...doc.features.flatMap((f): (readonly [string, PartHint])[] => {
    if (f.kind === 'cable') {
      const ends = [f.route[0]!, f.route.at(-1)!].map((p) => p.map((x) => value(x.expr)));
      const run = placesAlong(f, value);
      return [[f.id, { bends: true, ...(ends.flat().some((x) => x === undefined) ? {} : { ends: ends as unknown as V3[] }), ...(run ? { run: { way: run.way, across: run.across } } : {}) }] as const];
    }
    if (f.kind !== 'standardPart') return [];
    // A motor goes in where there is a way in. A part on its shaft may have a flat, and the shaft is drawn round.
    if (f.part === 'motor') return [[f.id, { bought: true, bite: MOTORS[f.size]?.shaft.flat ?? 0 }] as const];
    // The flat of a control from the library is drawn.
    if (f.part === 'part') return [[f.id, { bought: true }] as const];
    const h = f.part === 'screw' ? isoMetricHole(f.size) : undefined;
    const s = f.part === 'insert' ? THREADED_INSERTS[f.size] : undefined;
    const bite = h ? (h.nominal - h.tapDrill) / 2 : s ? (s.outside - s.hole) / 2 : undefined;
    const long = f.part === 'screw' && f.length ? value(f.length.expr) : undefined;
    const m = METRIC_SETS[f.size];
    const tool = s ? 'soldering iron, for the inserts' : !m ? undefined : f.part === 'nut' ? `${m.nut.across} mm spanner` : f.part !== 'screw' ? undefined : f.head === 'hex' ? `${m.hex.across} mm spanner` : `${f.head === 'countersunk' ? m.countersunk.key : m.socket.key} mm hex key`;
    const taken = takenBy(doc, f.id, value);
    const drawn = f.on ? sketches?.get(f.on.sketchId) : undefined;
    const seats = f.on && drawn && f.on.spots.flat().every((id) => drawn.points[id]) ? seatsOn(f.on, drawn, (id) => { throw new Error(id); }) : undefined;
    // Not built yet: nothing is known of it.
    if (f.on && !seats) return [[f.id, {}] as const];
    const places = seats ? seats.places.map(taken.at) : f.places.map((p) => p.map((x) => value(x.expr)) as unknown as V3).filter((p) => p.every((x) => x !== undefined)).map(taken.at);
    const dir = taken.dir(seats?.normal ?? dirOf(f.facing));
    const slanted = dir.every((x) => Math.abs(x) < 1 - 1e-6);
    return [[f.id, { facing: nearestWay(dir), ...(slanted ? { dir } : {}), places, last: LAST[f.part], ...(tool ? { tool } : {}), ...(long === undefined ? {} : { long }), ...(h ? { thick: h.nominal } : {}), ...(bite === undefined ? {} : { bite }), ...(s ? { melts: { long: s.length, across: s.outside } } : {}) }] as const];
  })]);
  // A belt goes on last: it is not what the wheels are put on.
  for (const b of beltsOf(doc).keys()) out.set(b, { ...out.get(b), last: 0.5 });
  for (const [a, b] of pairs) out.set(a, { ...out.get(a), runsWith: [...(out.get(a)?.runsWith ?? []), b] });
  for (const j of m.joints) if (j.kind === 'gears' && j.rolls) out.set(j.gear ?? j.body, { ...out.get(j.gear ?? j.body), rolls: { on: j.rolls.on, dir: j.byLine.dir, deep: j.rolls.deep } });
  return out;
}

const PLACES = new Set(['move', 'rotate', 'place']);

/** Body to the first body of the same shape: a copy that no later step changed, of a body that did not change after it either. */
function sameParts(doc: ModelDocument): (body: string) => string {
  const at = new Map(doc.features.map((f, i) => [f.id, i]));
  const changedAfter = (body: string, step: number): boolean => doc.features.some((f, i) => i > step && !f.suppressed && !PLACES.has(f.kind) && writesBody(f) === body);
  return function first(body): string {
    const f = doc.features[at.get(body) ?? -1];
    if (!f || !PLACES.has(f.kind) || !('copy' in f) || !f.copy || changedAfter(body, at.get(body)!) || changedAfter(f.target, at.get(body)!)) return body;
    return first(f.target);
  };
}

/** How long a cable is, in mm, as it was built. */
export function cableLength(f: CableFeature, value: (expr: string) => number | undefined): number | undefined {
  const places = f.route.map((p) => p.map((x) => value(x.expr)));
  const across = value(f.diameter.expr);
  const bend = f.bend ? value(f.bend.expr) : across === undefined ? undefined : across * EASY_BEND;
  if (bend === undefined || places.flat().some((x) => x === undefined)) return undefined;
  const route = cableRoute(places as unknown as V3[], bend);
  return 'kind' in route ? undefined : route.length;
}

/** What the assembly is made of. The same bought part on two lines of the program is one line here. */
export function partsList(doc: ModelDocument, bodies: readonly { readonly id: string; readonly name: string; readonly visible: boolean }[], params: RegenResult['paramValues'], looks: ReadonlyMap<string, { readonly bought?: string }> = new Map()): PartLine[] {
  const value = valueIn(doc, params);
  const buy = new Map<string, PartLine>();
  const make = new Map<string, PartLine>();
  const same = sameParts(doc);
  const belts = beltsOf(doc);
  for (const b of bodies) {
    const belt = belts.get(b.id);
    if (belt && b.visible) {
      const wide = belt.width === undefined ? undefined : value(belt.width);
      const name = `GT2 belt, closed, ${belt.length} mm (${belt.length / 2} teeth)${wide === undefined ? '' : `, ${Number(wide.toFixed(2))} mm wide`}`;
      const known = buy.get(name);
      buy.set(name, { id: known?.id ?? b.id, count: (known?.count ?? 0) + 1, name, get: 'buy', bodies: [...(known?.bodies ?? []), { id: b.id, count: 1 }] });
      continue;
    }
    const f = doc.features.find((x) => x.id === b.id);
    if (f?.kind === 'cable') {
      const [across, long] = [value(f.diameter.expr), cableLength(f, value)];
      const name = `Cable${across === undefined ? '' : `, ${Number(across.toFixed(2))} mm thick`}${long === undefined ? '' : `, ${Math.ceil(long - 1e-6)} mm long`}: ${b.name}`;
      if (b.visible) buy.set(b.id, { id: b.id, count: 1, name, get: 'buy', wire: { name: b.name, ...(long === undefined ? {} : { long: Math.ceil(long - 1e-6) }), ...(f.pins ? { pins: f.pins } : {}) }, bodies: [{ id: b.id, count: 1 }] });
      continue;
    }
    if (f?.kind !== 'standardPart') {
      if (!b.visible) continue;
      const shop = looks.get(b.id)?.bought;
      if (shop !== undefined) {
        const known = buy.get(shop);
        buy.set(shop, { id: known?.id ?? b.id, count: (known?.count ?? 0) + 1, name: shop, get: 'buy', bodies: [...(known?.bodies ?? []), { id: b.id, count: 1 }] });
        continue;
      }
      const first = same(b.id);
      const known = make.get(first);
      make.set(first, { id: known?.id ?? b.id, count: (known?.count ?? 0) + 1, name: known?.name ?? b.name, get: 'make', bodies: [...(known?.bodies ?? []), { id: b.id, count: 1 }] });
      continue;
    }
    const name = shopName(f.part, f.size, f.head, f.length ? value(f.length.expr) : undefined);
    const known = buy.get(name);
    buy.set(name, { id: known?.id ?? b.id, count: (known?.count ?? 0) + (f.on?.spots ?? f.places).length, name, get: 'buy', bodies: [...(known?.bodies ?? []), { id: b.id, count: (f.on?.spots ?? f.places).length }] });
  }
  return buy.size === 0 && [...make.values()].reduce((n, p) => n + p.count, 0) < 2 ? [] : [...make.values(), ...buy.values()];
}

/**
 * What each body weighs, in grams, from its volume and its material. A part to make needs a look(...) with a material; a screw, a nut and
 * a washer are steel and an insert is brass. A part from the library is only drawn from outside, so its weight is not known.
 */
export function weigh(doc: ModelDocument, looks: ReadonlyMap<string, SeenAs>, bodies: readonly { readonly id: string; readonly volume?: number }[]): Map<string, { readonly grams: number; readonly material: string }> {
  const bought = new Map(doc.features.flatMap((f) => (f.kind === 'standardPart' ? [[f.id, f.part] as const] : [])));
  const belts = beltsOf(doc);
  return new Map(bodies.flatMap((b) => {
    const part = bought.get(b.id);
    const material = part !== undefined ? FASTENERS[part] : belts.has(b.id) ? undefined : looks.get(b.id)?.material;
    const grams = material === undefined || b.volume === undefined ? undefined : gramsOf(b.volume, material);
    return grams === undefined ? [] : [[b.id, { grams, material: material! }] as const];
  }));
}

/** The parts list with the weights that are known. */
export function withWeights(parts: readonly PartLine[], weights: ReadonlyMap<string, { readonly grams: number; readonly material: string }>): PartLine[] {
  return parts.map((p) => {
    const all = p.bodies.map((b) => weights.get(b.id));
    if (all.some((w) => w === undefined)) return p;
    const [first] = all;
    return { ...p, grams: all.reduce((n, w) => n + w!.grams, 0), ...(all.every((w) => w!.material === first!.material) ? { material: first!.material } : {}) };
  });
}

/** A weight as people read it. */
export const weightText = (grams: number): string => (grams >= 1000 ? `${Number((grams / 1000).toPrecision(3))} kg` : grams < 1 ? 'less than 1 g' : `${Number(grams.toPrecision(3))} g`);
