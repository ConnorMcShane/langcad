// Parts that move. A program's joints say what may turn or slide; this file works out where each body is for a given setting, and
// moves everything through its range to find what runs into what. Only arithmetic on the built bodies: no model judges it.

import { localToModel, resolveRef, type AxisRef, type BodyState, type Compiled, type Joint, type JointAxis, type RegenResult, type SourceSpan, type TessellatedBody, type TopoRef } from '@cad/document';
import { cableWays, type CableWay } from './bending';
import { together } from './stays-on';
import { settled, withLoops, type Closing, type Loops } from './loops';
import { withPlanets } from './planets';
import { once } from './once';
import { restingAt, type Contact, type Resting } from './resting';
import { Solid, type V3 } from './solid';

/** A turn and a move: three rows of four numbers. */
export type Pose = readonly number[];

export const AT_REST: Pose = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

export interface Line {
  readonly point: V3;
  readonly dir: V3;
}

/** Something a person can set: a hinge, a slider, or the first gear of a train. */
export interface Drive {
  readonly id: string;
  readonly body: string;
  readonly unit: 'angle' | 'length';
  /** Radians or mm. */
  readonly from: number;
  readonly to: number;
  /** It has two ends, also when it goes round more than once. */
  readonly ends?: true;
}

export type Placed =
  | { readonly id: string; readonly kind: 'hinge' | 'slider'; readonly body: string; readonly on?: string; readonly line: Line }
  | { readonly id: string; readonly kind: 'gears'; /** What is driven: the gear, or the axle that it is fixed to. */ readonly body: string; /** The gear itself, when that is another body. */ readonly gear?: string; readonly by: string; readonly ratio: number; readonly line: Line; readonly byLine: Line; /** A rack: how far it can slide along its line before its teeth end (mm). */ readonly slides?: { readonly from: number; readonly to: number }; /** The gear rolls along the rack of this body, which stands still: `by` is its carriage, which may slide this far, and the teeth are this deep (mm). */ readonly rolls?: { readonly on: string; readonly from: number; readonly to: number; readonly deep: number }; /** How many teeth `by` and `body` have, for two gears, and which of them is a ring with its teeth inside. */ readonly teeth?: readonly [number, number]; readonly ring?: 'by' | 'body'; /** One of the two sits on this carrier, and turns this much further for each turn of it. See planets.ts. */ readonly carry?: { readonly by: string; readonly ratio: number }; /** The two gears whose teeth make this so, when they are others. */ readonly meshes?: readonly [string, string] }
  | { readonly id: string; readonly kind: 'fixed'; readonly body: string; readonly on: string };

export interface Mechanism {
  readonly joints: readonly Placed[];
  readonly drives: readonly Drive[];
  /** The hinges that close a loop, and the joints that follow others for it. */
  readonly loops?: Loops;
  /** What lies on another part and is pushed by it, and where it then is: worked out on the built shapes, see resting.ts. */
  readonly rests?: readonly (Resting & { readonly span: SourceSpan })[];
  readonly contacts?: readonly Contact[];
  /** Where the exploded view draws a part, from its own place (mm), when the program says it. */
  readonly byHand?: ReadonlyMap<string, V3>;
  /** The cables, which give way when what they join moves. */
  readonly cables?: readonly CableWay[];
  /** Joints that could not be placed, with the reason. */
  readonly lost: readonly { readonly id: string; readonly span: SourceSpan; readonly why: string }[];
}

export const NOTHING_MOVES: Mechanism = { joints: [], drives: [], lost: [] };

const FULL_TURN = 2 * Math.PI;
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const less = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

export function put(m: Pose, p: V3): V3 {
  return [0, 4, 8].map((r) => m[r]! * p[0] + m[r + 1]! * p[1] + m[r + 2]! * p[2] + m[r + 3]!) as unknown as V3;
}

/** First `b`, then `a`. (A function called `then` would make this module look like a promise, and an import of it would never end.) */
export function followed(b: Pose, a: Pose): Pose {
  // Asked for every two parts at every setting of every joint, so without small lists on the way.
  const out = new Array<number>(12);
  for (let r = 0; r < 12; r += 4) for (let c = 0; c < 4; c++) out[r + c] = a[r]! * b[c]! + a[r + 1]! * b[4 + c]! + a[r + 2]! * b[8 + c]! + (c === 3 ? a[r + 3]! : 0);
  return out;
}

export function back(m: Pose): Pose {
  const t: V3 = [m[3]!, m[7]!, m[11]!];
  return [0, 1, 2].flatMap((c) => [m[c]!, m[4 + c]!, m[8 + c]!, -(m[c]! * t[0] + m[4 + c]! * t[1] + m[8 + c]! * t[2])]);
}

function turned({ point: p, dir: [x, y, z] }: Line, angle: number): Pose {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const k = 1 - c;
  const r = [c + x * x * k, x * y * k - z * s, x * z * k + y * s, y * x * k + z * s, c + y * y * k, y * z * k - x * s, z * x * k - y * s, z * y * k + x * s, c + z * z * k];
  return [0, 3, 6].flatMap((i, row) => [r[i]!, r[i + 1]!, r[i + 2]!, p[row]! - (r[i]! * p[0] + r[i + 1]! * p[1] + r[i + 2]! * p[2])]);
}

/** The meshes with each body put where its pose says, to draw them. Only turns and moves: a normal turns along. */
export function movedMeshes(meshes: ReadonlyMap<string, TessellatedBody>, poses: ReadonlyMap<string, Pose>): TessellatedBody[] {
  return [...meshes].map(([id, mesh]) => {
    const m = poses.get(id);
    if (!m) return mesh;
    const turn = m.map((x, i) => (i % 4 === 3 ? 0 : x));
    const all = (from: Float32Array, by: Pose): Float32Array => {
      const out = new Float32Array(from.length);
      for (let i = 0; i + 2 < from.length; i += 3) out.set(put(by, [from[i]!, from[i + 1]!, from[i + 2]!]), i);
      return out;
    };
    return {
      faces: mesh.faces.map((f) => ({ ...f, positions: all(f.positions, m), normals: all(f.normals, turn) })),
      edges: mesh.edges.map((e) => ({ ...e, points: all(e.points, m) })),
      vertices: mesh.vertices.map((v) => ({ ...v, position: put(m, v.position) })),
    };
  });
}

// ---------- where the axes are ----------

/** The line with its direction along the way it mostly points: a face or an edge has none of its own, and + must mean one thing. */
function pointing(point: V3, dir: V3): Line {
  const len = Math.hypot(...dir) || 1;
  const main = [...dir].sort((a, b) => Math.abs(b) - Math.abs(a))[0]!;
  const k = (main < 0 ? -1 : 1) / len;
  return { point, dir: [dir[0] * k, dir[1] * k, dir[2] * k] };
}

function sameLine(a: Line, b: Line): boolean {
  const d = less(b.point, a.point);
  const along = dot(d, a.dir);
  return Math.abs(dot(a.dir, b.dir)) > 1 - 1e-6 && Math.hypot(...less(d, [a.dir[0] * along, a.dir[1] * along, a.dir[2] * along])) < 1e-3;
}

function lineOfRef(ref: TopoRef, body: BodyState | undefined): Line | string {
  if (!body) return 'the body with its axis is not there';
  const found = resolveRef(ref, body.tracked);
  const at = found.state === 'resolved' ? found.targets : found.state === 'ambiguous' ? found.candidates : [];
  // A round face that was cut in pieces still has one axis.
  const lines = at.flatMap((index): Line[] => {
    const f = body.tracked.items.find((i) => i.kind === ref.type && i.index === index)?.fingerprint;
    const from = f?.location ?? (f?.geom === 'line' ? f.centroid : undefined);
    return f?.axis && from ? [pointing(from, f.axis)] : [];
  });
  if (lines.length === 0) return ref.type === 'face' ? 'the face of its axis is not there, or is not round' : 'the edge of its axis is not there, or is not straight or round';
  return lines.every((l) => sameLine(lines[0]!, l)) ? lines[0]! : 'its axis fits more than one line';
}

function lineOf(axis: JointAxis, result: Pick<RegenResult, 'bodies' | 'sketches'>, ends: (sketch: string, line: string) => readonly [string, string] | undefined): Line | string {
  if (axis.kind === 'gear') {
    const sk = result.sketches.get(axis.sketchId);
    const p = sk?.points[axis.pointId];
    return sk && p ? pointing(localToModel(sk.frame, [p.x, p.y]), sk.frame.normal) : 'the sketch of its gear did not build';
  }
  const ref: AxisRef = axis.ref;
  if (ref.kind === 'originAxis') {
    const one = axis.against ? -1 : 1;
    return { point: axis.at ?? [0, 0, 0], dir: ref.axis === 'X' ? [one, 0, 0] : ref.axis === 'Y' ? [0, one, 0] : [0, 0, one] };
  }
  if (ref.kind === 'sketchLine') {
    const sk = result.sketches.get(ref.sketchId);
    const [a, b] = (ends(ref.sketchId, ref.lineId) ?? []).map((id) => sk?.points[id]);
    if (!sk || !a || !b) return 'the sketch line of its axis is not there';
    const [p, q] = [localToModel(sk.frame, [a.x, a.y]), localToModel(sk.frame, [b.x, b.y])];
    return pointing(p, less(q, p));
  }
  return lineOfRef(ref.kind === 'edge' ? ref.edge : ref.face, axis.body === undefined ? undefined : result.bodies.get(axis.body));
}

/** Where each joint lies on the bodies as they were built. */
function placedJoints(joints: readonly Joint[], result: Pick<RegenResult, 'bodies' | 'sketches'>, ends: (sketch: string, line: string) => readonly [string, string] | undefined): { readonly placed: Placed[]; readonly lost: Mechanism['lost']; readonly limits: ReadonlyMap<string, Drive>; readonly closing: readonly (Closing & { readonly span: SourceSpan })[]; readonly resting: readonly Extract<Joint, { kind: 'rests' }>[] } {
  const placed: Placed[] = [];
  const lost: Mechanism['lost'][number][] = [];
  const limits = new Map<string, Drive>();
  const closing: (Closing & { readonly span: SourceSpan })[] = [];
  const resting: Extract<Joint, { kind: 'rests' }>[] = [];
  for (const j of joints) {
    const gone = [j.body, ...('on' in j && j.on !== undefined ? [j.on] : []), ...(j.kind === 'gears' ? [j.by] : [])].find((x) => !result.bodies.has(x));
    if (gone !== undefined) {
      lost.push({ id: j.id, span: j.span, why: `there is no body '${gone}' in the finished model` });
      continue;
    }
    if (j.kind === 'fixed') {
      placed.push({ id: j.id, kind: 'fixed', body: j.body, on: j.on });
      continue;
    }
    if (j.kind === 'rests') {
      resting.push(j);
      continue;
    }
    const line = lineOf(j.axis, result, ends);
    const byLine = j.kind === 'gears' ? lineOf(j.byAxis, result, ends) : line;
    if (typeof line === 'string' || typeof byLine === 'string') {
      lost.push({ id: j.id, span: j.span, why: typeof line === 'string' ? line : (byLine as string) });
      continue;
    }
    if (j.kind === 'closes') {
      closing.push({ id: j.id, body: j.body, ...(j.on !== undefined ? { on: j.on } : {}), line, span: j.span });
      continue;
    }
    if (j.kind === 'gears' && j.rack) {
      const bar = j.axis.kind === 'ref' && j.axis.ref.kind === 'sketchLine' ? barOf(j.axis.ref, byLine, j.ratio, j.rack.spare, result, ends) : 'its line is not there';
      if (typeof bar === 'string') lost.push({ id: j.id, span: j.span, why: bar });
      else if (j.rack.rolls) {
        // Seen from the rack it is the gear that goes, the other way, and it turns once for its own length round.
        const { turns, carriage } = j.rack.rolls;
        const { line: way, slides } = bar;
        placed.push({ id: j.id, kind: 'gears', body: turns, ...(turns === j.by ? {} : { gear: j.by }), by: carriage, ratio: 1 / j.ratio, line: byLine, byLine: way, rolls: { on: j.body, from: -slides.to, to: -slides.from, deep: (j.rack.spare / Math.PI) * 4.5 } });
      } else placed.push({ id: j.id, kind: 'gears', body: j.body, by: j.by, ratio: j.ratio, byLine, ...bar });
    } else if (j.kind === 'gears') placed.push({ id: j.id, kind: 'gears', body: j.body, by: j.by, ratio: j.ratio, line, byLine, ...(j.teeth ? { teeth: j.teeth } : {}), ...(j.ring ? { ring: j.ring } : {}) });
    else {
      placed.push({ id: j.id, kind: j.kind, body: j.body, ...(j.on !== undefined ? { on: j.on } : {}), line });
      limits.set(j.body, { id: j.id, body: j.body, unit: j.kind === 'hinge' ? 'angle' : 'length', from: j.from, to: j.to });
    }
  }
  return { placed, lost, limits, closing, resting };
}

/**
 * A gear that is fixed to an axle turns the axle: the axle has the hinge, and everything on it goes along. Else the gear would be held
 * by the axle and driven by its teeth at once, and only one of the two would count.
 */
function onAxles(placed: readonly Placed[]): Placed[] {
  const holds = new Map(placed.flatMap((j) => (j.kind === 'gears' ? [] : [[j.body, j] as const])));
  const root = (body: string, seen: readonly string[] = []): string => {
    const h = holds.get(body);
    return h?.kind === 'fixed' && !seen.includes(body) ? root(h.on, [...seen, body]) : body;
  };
  const taken = new Set(placed.flatMap((j) => (j.kind === 'gears' ? [j.body] : [])));
  return placed.map((j) => {
    if (j.kind !== 'gears') return j;
    const axle = root(j.body);
    const h = holds.get(axle);
    if (axle === j.body || axle === root(j.by) || taken.has(axle) || !h || h.kind === 'fixed') return j;
    const goes = j.slides ? h.kind === 'slider' && Math.abs(dot(h.line.dir, j.line.dir)) > 1 - 1e-6 : h.kind === 'hinge' && sameLine(h.line, j.line);
    if (!goes) return j;
    taken.add(axle);
    return { ...j, body: axle, gear: j.body };
  });
}

/** The joints of a program, on the bodies as they were built. */
export function mechanismOf(...given: Parameters<typeof placedJoints>): Mechanism {
  const found = placedJoints(...given);
  const m = open(found, given[0]);
  // A part that rests on another one is not set by hand: its joint, or that of what it is fixed to, goes where the other part pushes it.
  const rests: NonNullable<Mechanism['rests']>[number][] = [];
  const lost: Mechanism['lost'][number][] = [];
  for (const r of found.resting) {
    const group = together(m, r.body, '');
    const drive = m.drives.find((d) => group.has(d.body));
    if (!drive || rests.some((x) => x.drive === drive)) lost.push({ id: r.id, span: r.span, why: `'${r.body}' has no joint of its own that is free: gears or another part move it already` });
    else if (group.has(r.on)) lost.push({ id: r.id, span: r.span, why: `'${r.body}' is fixed to '${r.on}', so it cannot be pushed by it` });
    else rests.push({ id: r.id, body: r.body, on: r.on, drive, span: r.span });
  }
  if (found.resting.length === 0) return withLoops(m, found.closing, posesSet);
  return withLoops({ ...m, drives: m.drives.filter((d) => !rests.some((r) => r.drive === d)), lost: [...m.lost, ...lost], rests }, found.closing, posesSet);
}

/** The mechanism without the hinges that close a loop. */
function open({ placed: drawn, lost: gone, limits }: ReturnType<typeof placedJoints>, joints: readonly Joint[]): Mechanism {
  const round = withPlanets(drawn, sameLine);
  const placed = onAxles(round.placed);
  const lost = [...gone, ...round.lost.map((l) => ({ ...l, span: joints.find((j) => j.id === l.id)!.span }))];
  const driven = new Set(placed.flatMap((j) => (j.kind === 'gears' ? [j.body] : [])));
  const drives = [...limits.values()].filter((d) => !driven.has(d.body));
  // The first gear of a train needs no hinge of its own: it turns about its middle.
  for (const j of placed) if (j.kind === 'gears' && !driven.has(j.by) && !limits.has(j.by) && !placed.some((x) => x.kind === 'fixed' && x.body === j.by) && !drives.some((d) => d.body === j.by)) drives.push({ id: j.id, body: j.by, unit: 'angle', from: 0, to: FULL_TURN });
  // A carriage that does not go along its rack would pull its gear out of the teeth.
  for (const j of placed) {
    const slide = j.kind === 'gears' && j.rolls ? placed.find((x) => x.kind === 'slider' && x.body === j.by) : undefined;
    if (j.kind === 'gears' && slide?.kind === 'slider' && Math.abs(dot(slide.line.dir, j.byLine.dir)) < 1 - 1e-6) return { joints: placed.filter((x) => x !== j), drives: [...limits.values()], lost: [...lost, { id: j.id, span: joints.find((x) => x.id === j.id)!.span, why: `'${j.by}' slides another way than the rack goes: give its slider the direction of the rack` }] };
  }
  // A rack ends: what turns its gear stops where its teeth, or the limits of its own slider, stop.
  const m: Mechanism = { joints: placed, drives, lost };
  return { ...m, drives: drives.map((d) => {
    const amount = amounts(m, new Map([[d.id, 1]]));
    return placed.reduce((now: Drive, j): Drive => {
      if (j.kind === 'gears' && j.rolls && j.by === d.body) {
        const own = placed.find((x) => x.kind === 'slider' && x.body === d.body);
        const same = own?.kind === 'slider' && dot(own.line.dir, j.byLine.dir) < 0 ? -1 : 1;
        const [low, high] = [j.rolls.from * same, j.rolls.to * same].sort((a, b) => a - b) as [number, number];
        const [from, to] = [Math.max(now.from, low), Math.min(now.to, high)];
        return from < to ? { ...now, from, to, ends: true } : now;
      }
      const k = j.kind === 'gears' && j.slides ? amount(j.body) : 0;
      if (j.kind !== 'gears' || !j.slides || k === 0) return now;
      const own = placed.find((x) => x.kind === 'slider' && x.body === j.body);
      const same = own?.kind === 'slider' && dot(own.line.dir, j.line.dir) < 0 ? -1 : 1;
      const teeth = [j.slides.from * same, j.slides.to * same].sort((a, b) => a - b);
      const limit = limits.get(j.body);
      const range = [Math.max(teeth[0]!, limit?.from ?? -Infinity) / k, Math.min(teeth[1]!, limit?.to ?? Infinity) / k].sort((a, b) => a - b);
      const free = limits.has(d.body);
      const [from, to] = [free ? Math.max(now.from, range[0]!) : now.ends ? Math.max(now.from, range[0]!) : range[0]!, free || now.ends ? Math.min(now.to, range[1]!) : range[1]!];
      return from < to ? { ...now, from, to, ends: true } : now;
    }, d);
  }) };
}

/** The joints of a program on the bodies it made. */
export function jointsOf(compiled: Compiled, result: Pick<RegenResult, 'bodies' | 'sketches' | 'paramValues'>): Mechanism {
  const byHand = compiled.exploded.size > 0 ? { byHand: new Map([...compiled.exploded].map(([id, x]) => [id, x.by] as const)) } : {};
  if (compiled.joints.length === 0) return { ...NOTHING_MOVES, ...byHand };
  const m = mechanismOf(compiled.joints, result, (sketch, line) => {
    const f = compiled.document.features.find((x) => x.id === sketch);
    const e = f?.kind === 'sketch' ? f.entities.find((x) => x.id === line) : undefined;
    return e?.kind === 'line' ? [e.start, e.end] : undefined;
  });
  const holds = new Map(m.joints.flatMap((j) => (j.kind === 'fixed' ? [[j.body, j.on] as const] : [])));
  const moves = new Set(m.joints.flatMap((j) => (j.kind === 'gears' ? [j.body, j.by] : [j.body])));
  const carrier = (body: string, seen: readonly string[] = []): string => {
    const on = holds.get(body);
    return on !== undefined && !seen.includes(on) ? carrier(on, [...seen, body]) : moves.has(body) ? body : '';
  };
  const cables = cableWays(compiled.document, result, (body) => carrier(body));
  return { ...m, ...byHand, ...(cables.length > 0 ? { cables } : {}) };
}

// ---------- where the bodies are ----------

/** The line a rack slides along, the way a turn of its gear pushes it, and how far its teeth reach. */
function barOf(ref: { readonly sketchId: string; readonly lineId: string }, gear: Line, radius: number, spare: number, result: Pick<RegenResult, 'sketches'>, ends: (sketch: string, line: string) => readonly [string, string] | undefined): { readonly line: Line; readonly slides: { readonly from: number; readonly to: number } } | string {
  const sk = result.sketches.get(ref.sketchId);
  const [a, b] = (ends(ref.sketchId, ref.lineId) ?? []).map((id) => sk?.points[id]);
  if (!sk || !a || !b) return 'the sketch of its rack did not build';
  const [p, q] = [localToModel(sk.frame, [a.x, a.y]), localToModel(sk.frame, [b.x, b.y])];
  const long = Math.hypot(...less(q, p));
  const along = less(q, p).map((x) => x / long) as unknown as V3;
  const w = less(p, gear.point);
  // How a point of the gear moves where it touches the bar.
  const push = dot([gear.dir[1] * w[2] - gear.dir[2] * w[1], gear.dir[2] * w[0] - gear.dir[0] * w[2], gear.dir[0] * w[1] - gear.dir[1] * w[0]], along);
  if (Math.abs(Math.abs(push) - radius) > 0.05) return 'the rack does not lie against this gear: draw it with meets: and the name of this gear';
  const dir: V3 = push < 0 ? [-along[0], -along[1], -along[2]] : along;
  const [s, t] = [dot(w, dir), dot(less(q, gear.point), dir)];
  return { line: { point: p, dir }, slides: { from: Math.min(0, spare - Math.max(s, t)), to: Math.max(0, -spare - Math.min(s, t)) } };
}

/** How far each body turns or slides at its own joint. A body that is fixed to a gear turns as that gear does. */
function amounts(m: Mechanism, values: ReadonlyMap<string, number>): (body: string) => number {
  const holds = new Map(m.joints.flatMap((j) => (j.kind === 'gears' ? [] : [[j.body, j] as const])));
  const drivenBy = new Map(m.joints.flatMap((j) => (j.kind === 'gears' ? [[j.body, j] as const] : [])));
  const leads = new Map([...m.drives, ...(m.rests ?? []).map((r) => r.drive), ...(m.loops?.follow ?? [])].map((d) => [d.body, d]));
  /** The way a body counts its own turn or slide as more, against that of a line: a hinge may look the other way than the gear on it. */
  const same = (body: string, line: Line): number => {
    const h = holds.get(body);
    if (h?.kind === 'fixed') return same(h.on, line);
    const own = h?.line ?? drivenBy.get(body)?.line ?? line;
    return dot(own.dir, line.dir) < 0 ? -1 : 1;
  };
  const amount = (body: string): number => {
    const g = drivenBy.get(body);
    if (g) {
      const push = g.ratio * amount(g.by) * same(g.by, g.byLine) * same(body, g.line);
      const carried = g.carry ? g.carry.ratio * amount(g.carry.by) * same(g.carry.by, g.line) * same(body, g.line) : 0;
      // A worm and its wheel lie across each other: the ratio says which way.
      return g.slides ? push : carried - push * (dot(g.line.dir, g.byLine.dir) < -0.5 ? -1 : 1);
    }
    const h = holds.get(body);
    if (h?.kind === 'fixed') return amount(h.on);
    const d = leads.get(body);
    return d ? (values.get(d.id) ?? 0) : 0;
  };
  return amount;
}

const turning = (m: Mechanism, drive: string, body: string): boolean => amounts(m, new Map([[drive, 1]]))(body) !== 0;

/** The settings of all joints, also of those that follow others round a loop. */
function allSet(m: Mechanism, given: ReadonlyMap<string, number>): ReadonlyMap<string, number> {
  const values = m.contacts ? new Map([...given, ...m.contacts.map((c) => [c.drive.id, restingAt(c, given.get(c.lead) ?? 0)] as const)]) : given;
  return m.loops ? settled(m.loops, (v) => posesSet(m, v), values).values : values;
}

/** Where each body goes when the drives stand at these values (radians or mm; 0 when not given). Bodies that stay are left out. */
export const posesOf = (m: Mechanism, values: ReadonlyMap<string, number>): Map<string, Pose> => posesSet(m, allSet(m, values));

function posesSet(m: Mechanism, values: ReadonlyMap<string, number>): Map<string, Pose> {
  const holds = new Map(m.joints.flatMap((j) => (j.kind === 'gears' ? [] : [[j.body, j] as const])));
  const drivenBy = new Map(m.joints.flatMap((j) => (j.kind === 'gears' ? [[j.body, j] as const] : [])));
  const leads = new Map([...m.drives, ...(m.rests ?? []).map((r) => r.drive), ...(m.loops?.follow ?? [])].map((d) => [d.body, d]));
  const first = new Map(m.joints.flatMap((j) => (j.kind === 'gears' ? [[j.by, j.byLine] as const] : [])));
  const amount = amounts(m, values);
  const done = new Map<string, Pose>();
  const pose = (body: string): Pose => {
    const known = done.get(body);
    if (known) return known;
    const [h, g] = [holds.get(body), drivenBy.get(body)];
    const base = h && 'on' in h && h.on !== undefined ? pose(h.on) : AT_REST;
    let own = AT_REST;
    if (h?.kind !== 'fixed') {
      const line = h?.line ?? g?.line ?? (leads.has(body) ? first.get(body) : undefined);
      const by = amount(body);
      if (line && (h?.kind === 'slider' || (!h && g?.slides))) own = [1, 0, 0, line.dir[0] * by, 0, 1, 0, line.dir[1] * by, 0, 0, 1, line.dir[2] * by];
      else if (line) own = turned(line, by);
    }
    const out = followed(own, base);
    done.set(body, out);
    return out;
  };
  const all = new Set(m.joints.flatMap((j) => (j.kind === 'gears' ? [j.body, j.by] : [j.body])));
  return new Map([...all].map((b) => [b, pose(b)]));
}

const still = (m: Pose): boolean => m.every((x, i) => Math.abs(x - AT_REST[i]!) < 1e-9);

/** The cables that do not lie as they are drawn when the bodies are at these poses: the places along each of them. */
export function bentCables(m: Mechanism, poses: ReadonlyMap<string, Pose>): Map<string, { readonly way: readonly V3[]; readonly across: number }> {
  return new Map((m.cables ?? []).flatMap((c) => {
    const [a, b] = [c.from, c.to].map((x) => (x === undefined ? undefined : poses.get(x)) ?? AT_REST) as [Pose, Pose];
    if (still(a) && still(b)) return [];
    const way = c.way.map((p, i): V3 => {
      const [q, r, k] = [put(a, p), put(b, p), c.share[i]!];
      return [q[0] + (r[0] - q[0]) * k, q[1] + (r[1] - q[1]) * k, q[2] + (r[2] - q[2]) * k];
    });
    return [[c.body, { way, across: c.across }] as const];
  }));
}

/** A cable that cannot reach: its two ends are further from each other than it is long. */
export interface ShortCable {
  readonly body: string;
  readonly long: number;
  readonly apart: number;
  /** The settings where they are furthest. */
  readonly at: readonly { readonly drive: Drive; readonly value: number }[];
}

export function shortCables(m: Mechanism): ShortCable[] {
  // Every cable is looked at with the joints at much the same settings.
  const known = new Map<string, Map<string, Pose>>();
  const posesAt = (values: ReadonlyMap<string, number>): Map<string, Pose> => {
    const key = [...values].map(([id, v]) => `${id}=${v}`).sort().join();
    let r = known.get(key);
    if (!r) known.set(key, (r = posesOf(m, values)));
    return r;
  };
  return (m.cables ?? []).flatMap((c): ShortCable[] => {
    if (c.from === c.to) return [];
    const [start, end] = [c.way[0]!, c.way.at(-1)!];
    const reach = (values: ReadonlyMap<string, number>): number => {
      const poses = posesAt(values);
      const [p, q] = [put(poses.get(c.from ?? '') ?? AT_REST, start), put(poses.get(c.to ?? '') ?? AT_REST, end)];
      return Math.hypot(...less(p, q));
    };
    const drawn = reach(new Map());
    // One joint after the other to where it pulls most, twice: the second time each with the others there.
    const values = new Map<string, number>();
    let far = drawn;
    for (let round = 0; round < 2; round++) for (const d of m.drives) for (const v of settings(d, m)) {
      const r = reach(new Map([...values, [d.id, v]]));
      if (r <= far + 1e-6) continue;
      far = r;
      values.set(d.id, v);
    }
    return far > c.long + 0.5 ? [{ body: c.body, long: c.long, apart: far, at: m.drives.flatMap((drive) => (values.has(drive.id) ? [{ drive, value: values.get(drive.id)! }] : [])) }] : [];
  });
}

// ---------- what runs into what ----------

/** Lines across the space two bodies share, in each direction. */
const LINES = 36;
/** Two parts that lie against each other are not in each other: a mesh of a round face is off by about this much (mm). */
const SKIN = 0.15;

const CYCLES = [(p: V3): V3 => p, (p: V3): V3 => [p[1], p[2], p[0]], (p: V3): V3 => [p[2], p[0], p[1]]] as const;
const BACK = [(p: V3): V3 => p, (p: V3): V3 => [p[2], p[0], p[1]], (p: V3): V3 => [p[1], p[2], p[0]]] as const;

/** Attached parts may have about 0.4 mm between them, for play. A part moved this far then reaches into the other one (mm). */
const REACH = 0.4 + 2 * SKIN;

/** A body seen along each of the three axes. */
type Views = (v: number) => Solid;
function viewsOf(s: Solid): Views {
  const made: (Solid | undefined)[] = [s];
  return (v) => (made[v] ??= s.moved(CYCLES[v]!));
}

/** The same for a body where it is drawn: its views are kept with it. */
function drawnViews(s: Solid): Views {
  return (v) => (v === 0 ? s : s.seen(`axis ${v - 1}`, CYCLES[v]!));
}

/** Whether a box, after a move, is clear of another one: the quick answer for most pairs, without a look at their surfaces. */
function boxClear(a: Solid, pose: Pose, b: Solid): boolean {
  for (let k = 0; k < 3; k++) {
    let [low, high] = [pose[k * 4 + 3]!, pose[k * 4 + 3]!];
    for (let c = 0; c < 3; c++) {
      const [x, y] = [pose[k * 4 + c]! * a.min[c]!, pose[k * 4 + c]! * a.max[c]!];
      low += Math.min(x, y);
      high += Math.max(x, y);
    }
    if (high < b.min[k]! || low > b.max[k]!) return true;
  }
  return false;
}

/** A place that is inside both bodies, deeper than their skin, or null. */
function clash(a: Views, b: Views, skin = SKIN): V3 | null {
  let best = null as { readonly len: number; readonly at: V3 } | null;
  for (let v = 0; v < 3; v++) {
    const [whole, q] = [a(v), b(v)];
    const lo = [0, 1, 2].map((k) => Math.max(whole.min[k]!, q.min[k]!));
    const hi = [0, 1, 2].map((k) => Math.min(whole.max[k]!, q.max[k]!));
    if (lo.some((x, k) => hi[k]! - x < 2 * skin)) return null;
    const p = whole.over(lo, hi, 2 * skin);
    for (let i = 0; i < LINES; i++) {
      for (let j = 0; j < LINES; j++) {
        const x = lo[0]! + ((i + 0.5) / LINES) * (hi[0]! - lo[0]!);
        const y = lo[1]! + ((j + 0.5) / LINES) * (hi[1]! - lo[1]!);
        const s = p.crossings(x, y);
        const t = s.length > 0 ? q.crossings(x, y) : s;
        for (let m = 0; m + 1 < s.length; m += 2) {
          for (let n = 0; n + 1 < t.length; n += 2) {
            const [from, to] = [Math.max(s[m]!, t[n]!), Math.min(s[m + 1]!, t[n + 1]!)];
            if (to - from <= Math.max(2 * skin, best?.len ?? 0)) continue;
            const z = (from + to) / 2;
            const deep = ([[skin, 0], [-skin, 0], [0, skin], [0, -skin]] as const).every(([dx, dy]) => p.has([x + dx, y + dy, z]) && q.has([x + dx, y + dy, z]));
            if (deep) best = { len: to - from, at: BACK[v]!([x, y, z]) };
          }
        }
      }
    }
    if (best) return best.at;
  }
  return null;
}

/** Two bodies that are in each other as they are drawn. */
export interface Overlap {
  readonly a: string;
  readonly b: string;
  readonly at: V3;
}

/** How one drive runs: free all the way, or the first setting at which two parts meet. */
export interface Travel {
  readonly drive: Drive;
  readonly hits: readonly { readonly a: string; readonly b: string; readonly value: number; readonly at: V3 }[];
  /** The body whose ends these are: the one that is set, or the rack it slides. */
  readonly body: string;
  /** The box around it at each end. */
  readonly ends: readonly { readonly value: number; readonly min: V3; readonly max: V3 }[];
  /** What it turns through teeth or a belt, and how far for one turn of its own. Less than 0 is the other way round. */
  readonly turns: readonly { readonly body: string; readonly ratio: number; /** About an axis across its own. */ readonly across?: true }[];
  /** What goes along in a loop, and how far to either side of how it is drawn (radians or mm). */
  readonly follows?: readonly { readonly body: string; readonly unit: Drive['unit']; readonly from: number; readonly to: number; /** It rests on `on`, but its own joint keeps it in the air for a part of the way. */ readonly hangs?: NonNullable<Contact['hangs']> & { readonly on: string } }[];
  /** A gear on a carriage that rolls along the rack of `on`, and how often it turns from one end to the other. */
  readonly rolls?: readonly { readonly body: string; readonly on: string; readonly turns: number }[];
}

export interface MotionReport {
  /** Joints that attach two parts with nothing between them but air. */
  readonly apart: readonly { readonly id: string; readonly a: string; readonly b: string }[];
  readonly overlaps: readonly Overlap[];
  readonly travels: readonly Travel[];
}

/** Close to where it is drawn, in mm and in degrees: even steps can be as long as a few teeth of a gear, and would then miss every one of them. */
const CLOSE = { length: [0.6, 1.3, 2.4, 4.3], angle: [1.7, 3.9, 7.3, 13.1].map((x) => (x * Math.PI) / 180) };

/** Settings to try for a drive: evenly over its range, a few close to the start, and for gears also within one tooth. */
function settings(d: Drive, m: Mechanism): number[] {
  const n = d.unit === 'angle' ? Math.max(12, Math.min(36, Math.ceil((d.to - d.from) / (Math.PI / 18)))) : 16;
  const out = Array.from({ length: n + 1 }, (_, i) => d.from + ((d.to - d.from) * i) / n);
  if (m.joints.some((j) => j.kind === 'gears')) out.push(...Array.from({ length: 9 }, (_, i) => d.from + ((d.to - d.from) * (i + 1)) / 997));
  const rest = Math.min(d.to, Math.max(d.from, 0));
  const way = d.to - rest >= rest - d.from ? 1 : -1;
  out.push(...CLOSE[d.unit].map((x) => rest + way * x).filter((x) => x > d.from && x < d.to));
  // From where it is drawn, outwards: the first hit is then the one a person would feel.
  return out.sort((a, b) => Math.abs(a) - Math.abs(b));
}

/**
 * `bite`: how deep two bodies may be in each other on purpose (mm), such as the thread of a screw in the part it holds. `bends`: the
 * cables, which give way, so nothing runs into them on its way.
 */
export function checkMotion(m: Mechanism, meshes: ReadonlyMap<string, TessellatedBody>, bite: (a: string, b: string) => number = () => 0, bends: ReadonlySet<string> = new Set()): MotionReport {
  const skin = (a: string, b: string): number => SKIN + bite(a, b);
  const solids = new Map([...meshes].flatMap(([id, mesh]) => {
    const s = Solid.ofMesh(mesh);
    return s ? [[id, s] as const] : [];
  }));
  const ids = [...solids.keys()];
  const views = new Map(ids.map((id) => [id, drawnViews(solids.get(id)!)]));
  const pairs = ids.flatMap((a, i) => ids.slice(i + 1).map((b, k) => [a, b, i, i + 1 + k] as const));
  const overlaps = pairs.flatMap(([a, b]): Overlap[] => {
    const deep = skin(a, b);
    const at = once(solids.get(a)!, solids.get(b)!, `clash ${deep}`, () => clash(views.get(a)!, views.get(b)!, deep));
    return at ? [{ a, b, at }] : [];
  });
  const near = (x: string, y: string): boolean => {
    const [a, b] = [solids.get(x)!, views.get(y)!];
    return once(a, solids.get(y)!, 'near', () => clash(views.get(x)!, b) !== null || [0, 1, 2].some((k) => [REACH, -REACH].some((d) => clash(viewsOf(a.moved((p) => p.map((c, i) => (i === k ? c + d : c)) as unknown as V3)), b) !== null)));
  };
  const fixed = m.joints.flatMap((j) => (j.kind === 'fixed' && solids.has(j.body) && solids.has(j.on) ? [j] : []));
  /** A cap on a pin that is pressed into a crank is held by the crank: from part to part, through all that goes with it. */
  const heldThrough = (body: string, on: string): boolean => {
    const group = new Set([body]);
    for (let n = 0; n !== group.size; ) {
      n = group.size;
      for (const j of fixed) if (group.has(j.body) !== group.has(j.on)) group.add(j.body).add(j.on);
    }
    group.delete(body);
    for (const todo = [body]; todo.length > 0; ) {
      const x = todo.pop()!;
      for (const y of [...group]) if (near(x, y)) {
        if (y === on) return true;
        group.delete(y);
        todo.push(y);
      }
    }
    return false;
  };
  const apart = fixed.flatMap((j) => (near(j.body, j.on) || heldThrough(j.body, j.on) ? [] : [{ id: j.id, a: j.body, b: j.on }]));
  const already = new Set(overlaps.map((o) => `${o.a} ${o.b}`));
  // What rests on a cam touches it all the way. Only when its own joint ends too early the two run into each other.
  const touching = new Set((m.contacts ?? []).filter((c) => !c.stopped).flatMap((c) => [...together(m, c.body, '')].flatMap((a) => [...together(m, c.on, '')].flatMap((b) => [`${a} ${b}`, `${b} ${a}`]))));
  const stiff = pairs.filter(([a, b]) => !bends.has(a) && !bends.has(b));
  const travels = m.drives.map((drive): Travel => {
    const hits = new Map<string, Travel['hits'][number]>();
    const goes = [...(m.loops?.follow ?? []), ...(m.contacts ?? []).filter((c) => c.lead === drive.id).map((c) => c.drive)].map((f) => ({ f, from: 0, to: 0 }));
    for (const value of settings(drive, m)) {
      const set = allSet(m, new Map([[drive.id, value]]));
      for (const g of goes) [g.from, g.to] = [Math.min(g.from, set.get(g.f.id) ?? 0), Math.max(g.to, set.get(g.f.id) ?? 0)];
      const poses = posesSet(m, set);
      // Parts that are fixed to each other go the same way, so there are far fewer ways to go than parts.
      const ways = new Map<string, number>();
      const wayOf = (id: string): number => {
        const p = (poses.get(id) ?? AT_REST).join();
        if (!ways.has(p)) ways.set(p, ways.size);
        return ways.get(p)!;
      };
      const goesBy = ids.map(wayOf);
      const between = new Map<number, Pose | null>();
      for (const [a, b, i, j] of stiff) {
        // Two parts that move as one cannot meet.
        if (goesBy[i] === goesBy[j]) continue;
        const pb = poses.get(b) ?? AT_REST;
        const two = goesBy[i]! * ids.length + goesBy[j]!;
        let rel = between.get(two);
        if (rel === undefined) {
          // Seen from b, only a moves.
          const r = followed(poses.get(a) ?? AT_REST, back(pb));
          between.set(two, (rel = still(r) ? null : r));
        }
        if (rel === null) continue;
        const key = `${a} ${b}`;
        if (already.has(key) || hits.has(key) || touching.has(key)) continue;
        const [own, other] = [solids.get(a)!, solids.get(b)!];
        if (boxClear(own, rel, other) || boxClear(other, back(rel), own)) continue;
        const deep = skin(a, b);
        const at = once(own, other, `clash ${deep} at ${rel.join()}`, () => {
          const moved = own.posed(rel);
          return [0, 1, 2].some((k) => moved.max[k]! < other.min[k]! || moved.min[k]! > other.max[k]!) ? null : clash(viewsOf(moved), views.get(b)!, deep);
        });
        if (at) hits.set(key, { a, b, value, at: put(pb, at) });
      }
    }
    const bar = m.joints.find((j) => j.kind === 'gears' && j.slides && drive.ends && turning(m, drive.id, j.body));
    const seen = bar?.body ?? drive.body;
    const body = solids.get(seen);
    const ends = !body ? [] : [drive.from, drive.to].filter((v) => Math.abs(v) > 1e-9 && !(drive.unit === 'angle' && Math.abs(v - FULL_TURN) < 1e-9)).map((value) => {
      const s = body.posed(posesOf(m, new Map([[drive.id, value]])).get(seen) ?? AT_REST);
      return { value, min: s.min, max: s.max };
    });
    const [amount, line] = [amounts(m, new Map([[drive.id, 1]])), new Map([...m.joints].sort((a, b) => Number(b.kind === 'gears') - Number(a.kind === 'gears')).flatMap((j) => ('line' in j ? [[j.body, j.line] as const] : [])))];
    const own = line.get(drive.body) ?? m.joints.flatMap((j) => (j.kind === 'gears' && j.by === drive.body ? [j.byLine] : []))[0];
    const rolls = m.joints.flatMap((j) => (j.kind === 'gears' && j.rolls && j.by === drive.body ? [{ body: j.gear ?? j.body, on: j.rolls.on, turns: (j.ratio * (drive.to - drive.from)) / FULL_TURN }] : []));
    const turns = drive.unit !== 'angle' ? [] : m.joints.flatMap((j) => {
      if (j.kind !== 'gears' || j.slides || amount(j.body) === 0) return [];
      const lean = own ? dot(own.dir, (line.get(j.body) ?? j.line).dir) : 1;
      return [{ body: j.body, ratio: amount(j.body) * (lean < -0.5 ? -1 : 1), ...(Math.abs(lean) < 0.5 ? { across: true as const } : {}) }];
    });
    const follows = goes.filter((g) => g.to - g.from > 1e-6).map(({ f, from, to }) => {
      const c = m.contacts?.find((x) => x.drive === f);
      return { body: f.body, unit: f.unit, from, to, ...(c?.hangs ? { hangs: { ...c.hangs, on: c.on } } : {}) };
    });
    return { drive, hits: [...hits.values()], body: seen, ends, turns, ...(follows.length > 0 ? { follows } : {}), ...(rolls.length > 0 ? { rolls } : {}) };
  });
  return { overlaps, travels, apart };
}
