// Measures for machines (ADR-031): which motor drives what, how far and how fast, and what holds the motor. All of it comes from the
// joints and the shapes of the program that was built. A model may choose its own names, parts and way to pass the movement on.

import { MOTORS } from '@cad/document';
import type { V3 } from '@cad/engine';
import { put, type Drive, type Line, type Pose } from '@cad/engine/moving';
import { about, cornersOf, poseAt } from './assembly';
import type { Check, Part } from './checks';
import { range, reach } from './fit';
import type { Solid } from './solid';

/** A small turn (radians), to see what goes along and how fast. */
const LITTLE = 0.2;

export interface Motor {
  readonly id: string;
  readonly size: string;
  readonly shaft: Line;
  /** The middles of its screw holes. */
  readonly holes: readonly V3[];
}

const AXES: Readonly<Record<string, V3>> = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] };

/** The motors of a size, with their shafts and screw holes as they are in the model. */
export function motorsOf(p: Part, size?: string): Motor[] {
  return p.built.compiled.document.features.flatMap((f): Motor[] => {
    if (f.kind !== 'standardPart' || f.part !== 'motor' || (size !== undefined && f.size !== size)) return [];
    const known = MOTORS[f.size];
    const round = p.bodies.find((b) => b.id === f.id)?.round ?? [];
    const of = (across: number | undefined) => round.filter((r) => across !== undefined && Math.abs(r.diameter - across) < 0.01);
    const shaft = of(known?.shaft.across)[0];
    const dir = shaft && AXES[shaft.along];
    if (!shaft || !dir) return [];
    return [{ id: f.id, size: f.size, shaft: { point: shaft.at[0] as unknown as V3, dir }, holes: of(known?.holes.across).filter((r) => r.along === shaft.along).flatMap((r) => r.at as unknown as V3[]) }];
  });
}

/** How far a point is from a line. */
export function off(line: Line, at: V3): number {
  const d = at.map((x, k) => x - line.point[k]!) as unknown as V3;
  const on = d[0] * line.dir[0] + d[1] * line.dir[1] + d[2] * line.dir[2];
  return Math.hypot(...d.map((x, k) => x - on * line.dir[k]!));
}

const parallel = (a: V3, b: V3): boolean => Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) > 0.999;

export function lineOf(p: Part, d: Drive): Line | undefined {
  const j = p.built.mechanism.joints.find((x) => x.id === d.id);
  return j && 'line' in j ? j.line : undefined;
}

/** What the shaft of this motor turns: the joints on its axis. */
export const drivenBy = (p: Part, m: Motor): Drive[] =>
  p.built.mechanism.drives.filter((d) => {
    const line = lineOf(p, d);
    return d.unit === 'angle' && line !== undefined && parallel(line.dir, m.shaft.dir) && off(m.shaft, line.point) < 0.3;
  });

/** The bodies that are not where they were when a joint is moved a little. */
export const carried = (p: Part, d: Drive): Set<string> =>
  new Set([...poseAt(p, d, d.unit === 'angle' ? LITTLE : 1)].filter(([, m]) => m.some((x, i) => Math.abs(x - (i % 5 === 0 ? 1 : 0)) > 1e-6)).map(([id]) => id));

/** How far a pose turns about a direction (radians), with its sign. */
export function turnAbout(m: Pose | undefined, dir: V3): number {
  if (!m) return 0;
  const sin = ((m[9]! - m[6]!) * dir[0] + (m[2]! - m[8]!) * dir[1] + (m[4]! - m[1]!) * dir[2]) / 2;
  return Math.atan2(sin, (m[0]! + m[5]! + m[10]! - 1) / 2);
}

/** How fast a body turns, as a share of the joint. */
export const speedOf = (p: Part, d: Drive, id: string, dir: V3): number => turnAbout(poseAt(p, d, LITTLE).get(id), dir) / LITTLE;

/** The motors of these sizes, and nothing else that turns by itself. */
export function motors(want: Readonly<Record<string, number>>): Check {
  const words = Object.entries(want).map(([size, count]) => `${count} x ${size}`).join(', ');
  return about('motors', 'The motors that were asked for', words, (_made, p) => {
    const all = motorsOf(p);
    const count = (size: string): number => all.filter((m) => m.size === size).length;
    return { pass: Object.entries(want).every(([size, c]) => count(size) === c) && all.length === Object.values(want).reduce((a, b) => a + b, 0), actual: [...new Set(all.map((m) => m.size))].map((s) => `${count(s)} x ${s}`).join(', ') || 'no motor' };
  }, { weight: 2, group: 'structure' });
}

/** Each motor is held by two screws or more, which go through its own screw holes. */
export function screwedOn(count: number): Check {
  return about('held', 'Screws hold each motor', `2 or more in the holes of each of ${count}`, (_made, p) => {
    const screws = p.built.compiled.document.features.flatMap((f) => (f.kind === 'standardPart' && f.part === 'screw' ? p.bodies.filter((b) => b.id === f.id) : []));
    const all = motorsOf(p);
    const held = all.map((m) => m.holes.filter((h) => screws.some((s) => s.round.some((r) => AXES[r.along] !== undefined && parallel(AXES[r.along]!, m.shaft.dir) && r.at.some((at) => off({ point: h, dir: m.shaft.dir }, at as unknown as V3) < 0.3)))).length);
    return { pass: all.length >= count && held.every((k) => k >= 2), actual: all.map((m, i) => `${m.id}: ${held[i]}`).join(', ') || 'no motor' };
  }, { weight: 3 });
}

/** Two directions at a right angle to a line. */
export function across(dir: V3): readonly [V3, V3] {
  const side: V3 = Math.abs(dir[2]) < 0.9 ? [dir[1], -dir[0], 0] : [1, 0, 0];
  const long = Math.hypot(...side);
  const u = side.map((c) => c / long) as unknown as V3;
  return [u, [dir[1] * u[2] - dir[2] * u[1], dir[2] * u[0] - dir[0] * u[2], dir[0] * u[1] - dir[1] * u[0]]];
}

/** Of eight directions round a point of an axis, in how many there is material within `most`. */
export function around(s: Solid, at: V3, dir: V3, most: number): number {
  const [u, w] = across(dir);
  return range(0, 315, 8).filter((a) => {
    const [c, i] = [Math.cos((a * Math.PI) / 180), Math.sin((a * Math.PI) / 180)];
    return reach(s, at, [0, 1, 2].map((k) => c * u[k]! + i * w[k]!) as unknown as V3, most, 0.25) !== null;
  }).length;
}

/** The middle of the end of a body that is furthest from a line, with a joint at a setting. */
export function tipOf(p: Part, id: string, from: Line, pose?: Pose): V3 {
  const all = cornersOf(p, id);
  const far = Math.max(...all.map((v) => off(from, v)));
  const end = all.filter((v) => off(from, v) > far - 3);
  const [low, high] = [Math.min, Math.max].map((f) => [0, 1, 2].map((k) => f(...end.map((v) => v[k]!))) as unknown as V3) as [V3, V3];
  const middle = low.map((x, k) => (x + high[k]!) / 2) as unknown as V3;
  return pose ? put(pose, middle) : middle;
}
