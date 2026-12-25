// Checks for assemblies (ADR-025): the parts, what is bought, the joints, whether anything runs into anything, and whether it can be put
// together. The collisions and the way in come from the shapes, not from what the program says of itself.

import type { V3 } from '@cad/engine';
import { posesOf, put, type Drive, type Line, type Pose } from '@cad/engine/moving';
import type { Check, CheckContext, Part } from './checks';
import { fit } from './fit';
import { pieces, type Piece } from './motion';
import type { Solid } from './solid';
import type { CheckGroup, CheckResult } from './types';

const n = (x: number): string => String(Number(x.toFixed(2)) + 0);

type Ask = (c: CheckContext['part']) => Pick<CheckResult, 'pass' | 'actual'>;
const check = (id: string, group: CheckGroup, label: string, weight: number, expected: string, ask: Ask): Check => ({ id, group, label, weight, run: ({ part }) => ({ expected, ...ask(part) }) });

const boughtIds = (p: Part): Set<string> => new Set(p.built.compiled.document.features.flatMap((f) => (f.kind === 'standardPart' ? [f.id] : [])));

/** The parts that are made, each as a solid of its own. */
export function madePieces(p: Part): Piece[] {
  const bought = boughtIds(p);
  return pieces(p).filter((q) => !bought.has(q.id));
}

export function madeParts(count: number): Check {
  return check('parts', 'valid', `${count} parts to make, each one closed solid`, 2, `${count} parts, 1 solid each`, (p) => {
    const bought = boughtIds(p);
    const made = p.bodies.filter((b) => !bought.has(b.id));
    return { pass: made.length === count && made.every((b) => (b.solids ?? 1) === 1), actual: made.map((b) => `${b.id}: ${b.solids ?? 1}`).join(', ') || 'none' };
  });
}

/** Bought parts by the start of their name in the shop, such as "M4 x" for a screw, and how many of each. */
export function buys(want: readonly { readonly what: string; readonly starts: string; readonly has: string; readonly count: number }[]): Check {
  return check('bought', 'structure', 'The right things to buy, and as many as needed', 3, want.map((w) => `${w.count} ${w.what}`).join(', '), (p) => {
    const list = p.built.report.parts.filter((l) => l.get === 'buy');
    const count = (w: (typeof want)[number]): number => list.filter((l) => l.name.startsWith(w.starts) && l.name.includes(w.has)).reduce((s, l) => s + l.count, 0);
    const all = list.reduce((s, l) => s + l.count, 0);
    return { pass: want.every((w) => count(w) === w.count) && all === want.reduce((s, w) => s + w.count, 0), actual: list.map((l) => `${l.count} x ${l.name}`).join(', ') || 'nothing is bought' };
  });
}

/** Nothing is inside anything else, as drawn and at every setting of every joint. */
export function clear(): Check {
  return check('clear', 'shape', 'No part runs into another, as drawn and on its way', 4, 'no collision', (p) => {
    const m = p.built.report.motion;
    if (!m) return { pass: false, actual: 'there is one part only' };
    const drawn = m.overlaps.map((o) => `${o.a} and ${o.b} are in each other`);
    const way = m.travels.flatMap((t) => t.hits.slice(0, 1).map((h) => `${h.a} runs into ${h.b}`));
    return { pass: drawn.length + way.length === 0, actual: [...drawn, ...way].slice(0, 3).join('; ') || 'free' };
  });
}

export function goesTogether(): Check {
  return check('order', 'shape', 'It can be put together, one part after the other', 3, 'a straight way in for each part', (p) => {
    const steps = p.built.report.fit;
    const stuck = steps.filter((s) => s.stuck).map((s) => s.body);
    return { pass: steps.length > 1 && stuck.length === 0, actual: steps.length < 2 ? 'there is one part only' : stuck.length > 0 ? `no way in for ${stuck.join(', ')}` : steps.map((s) => s.body).join(', then ') };
  });
}

// ---------- joints ----------

export interface Motion {
  readonly kind: 'hinge' | 'slider';
  readonly along: V3;
  /** For a hinge: a point its axis goes through. */
  readonly through?: V3;
}

const DEG = Math.PI / 180;

/** The joints of the program that move this way. */
export function drivesOf(p: Part, want: Motion): { readonly drive: Drive; readonly line: Line }[] {
  const { joints, drives } = p.built.mechanism;
  return drives.flatMap((drive) => {
    const j = joints.find((x) => x.id === drive.id);
    if (!j || j.kind !== want.kind || !('line' in j)) return [];
    const { point, dir } = j.line;
    if (Math.abs(dir[0] * want.along[0] + dir[1] * want.along[1] + dir[2] * want.along[2]) < 0.999) return [];
    if (want.through) {
      const d = want.through.map((x, k) => x - point[k]!) as unknown as V3;
      const on = d[0] * dir[0] + d[1] * dir[1] + d[2] * dir[2];
      if (Math.hypot(...d.map((x, k) => x - on * dir[k]!)) > 0.3) return [];
    }
    return [{ drive, line: j.line }];
  });
}

/** Whether a point of a body gets from one place to another when one joint is moved that far, either way. */
export function carries(p: Part, joint: Motion, by: number, body: string, from: V3, to: V3): boolean {
  return drivesOf(p, joint).some(({ drive }) => [by, -by].some((v) => {
    if (v < drive.from - 1e-6 || v > drive.to + 1e-6) return false;
    const pose = posesOf(p.built.mechanism, new Map([[drive.id, v]])).get(body);
    return pose !== undefined && Math.hypot(...put(pose, from).map((x, k) => x - to[k]!)) < 0.3;
  }));
}

export function moves(id: string, label: string, want: Motion, span: number): Check {
  const show = (x: number): string => (want.kind === 'hinge' ? `${n(x / DEG)} degrees` : `${n(x)} mm`);
  return check(id, 'structure', label, 3, `a ${want.kind} there, over at least ${show(span)}`, (p) => {
    const best = Math.max(0, ...drivesOf(p, want).map(({ drive }) => drive.to - drive.from));
    return { pass: best >= span - 1e-6, actual: best === 0 ? `no such ${want.kind}` : `a ${want.kind} over ${show(best)}` };
  });
}

/** Poses of all bodies with every joint moved a little. */
export const stirred = (p: Part, by = 0.3): Map<string, Pose> => posesOf(p.built.mechanism, new Map(p.built.mechanism.drives.map((d) => [d.id, d.to >= by ? by : -by])));

/** The parts that are bought, each as a solid of its own. */
export function boughtPieces(p: Part): Piece[] {
  const bought = boughtIds(p);
  return pieces(p).filter((q) => bought.has(q.id));
}

/** A question about the parts that are made. */
export const about = (id: string, label: string, expected: string, test: (made: readonly Piece[], p: Part) => { readonly pass: boolean; readonly actual: string }, more: { readonly weight?: number; readonly group?: CheckGroup } = {}): Check =>
  fit(id, label, expected, (_s, p) => test(madePieces(p), p), more);

// ---------- measures ----------

export const sizeOf = (s: Solid): V3 => [0, 1, 2].map((k) => s.max[k]! - s.min[k]!) as unknown as V3;
export const middleOf = (s: Solid): V3 => [0, 1, 2].map((k) => (s.min[k]! + s.max[k]!) / 2) as unknown as V3;
export const cornersOf = (p: Part, id: string): V3[] => (p.built.meshes.get(id)?.faces ?? []).flatMap((f) => Array.from({ length: f.positions.length / 3 }, (_, i): V3 => [f.positions[i * 3]!, f.positions[i * 3 + 1]!, f.positions[i * 3 + 2]!]));
export const turnOf = (m: Pose | undefined): number => (m ? Math.acos(Math.max(-1, Math.min(1, (m[0]! + m[5]! + m[10]! - 1) / 2))) : 0);
export const poseAt = (p: Part, d: Drive, value: number): Map<string, Pose> => posesOf(p.built.mechanism, new Map([[d.id, value]]));
/** At least so many parts, none of them in pieces. */
/** `instead` counts bought parts that stand in for parts to make, such as wheels from the library. */
export const sound = (least: number, instead: (p: Part) => number = () => 0): Check =>
  about('parts', `At least ${least} parts to make, each one closed solid`, `${least} or more, 1 solid each`, (made, p) => {
    const broken = p.bodies.filter((b) => made.some((q) => q.id === b.id) && (b.solids ?? 1) !== 1).map((b) => b.id);
    const other = instead(p);
    return { pass: made.length + other >= least && broken.length === 0, actual: `${made.length} parts${other > 0 ? ` and ${other} bought` : ''}${broken.length > 0 ? `, in pieces: ${broken.join(', ')}` : ''}` };
  }, { group: 'valid' });
