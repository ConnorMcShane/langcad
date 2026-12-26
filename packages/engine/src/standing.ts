// What a thing with wheels stands on. A motor that hangs lower than the wheels builds without a word, and the wheels are then in the air.

import type { Compiled } from '@cad/document';
import type { BodyFacts3D } from './report';

export interface BelowWheels {
  /** The round parts that turn about level axes and reach down equally far. */
  readonly wheels: readonly string[];
  /** What is lower than they are, the lowest first, and by how much (mm). */
  readonly lower: readonly { readonly id: string; readonly by: number }[];
}

const SAME = 0.05;

/** Where a round body that fills its box turns about X or Y, or undefined. */
function wheelAxis(b: BodyFacts3D): readonly [along: string, at: number] | undefined {
  for (const [k, along] of (['X', 'Y'] as const).entries()) {
    const other = 1 - k;
    const across = b.max[2]! - b.min[2]!;
    const middle = [(b.min[other]! + b.max[other]!) / 2, (b.min[2]! + b.max[2]!) / 2];
    if (Math.abs(b.max[other]! - b.min[other]! - across) < SAME && b.round.some((r) => r.along === along && Math.abs(r.diameter - across) < SAME && r.at.some((p) => Math.abs(p[other]! - middle[0]!) < SAME && Math.abs(p[2]! - middle[1]!) < SAME))) return [along, middle[0]!];
  }
  return undefined;
}

/** Undefined when it has no wheels to stand on, or stands on them. Up is Z, as everywhere in the report. */
export function belowWheels(compiled: Compiled, bodies: readonly BodyFacts3D[]): BelowWheels | undefined {
  const turning = new Set(compiled.joints.flatMap((j) => (j.kind === 'hinge' ? [j.body] : [])));
  // What is fixed to a part that turns, turns with it.
  for (let more = true; more; ) {
    more = false;
    for (const j of compiled.joints) if (j.kind === 'fixed' && turning.has(j.on) && !turning.has(j.body)) more = turning.add(j.body).size > 0;
  }
  const geared = new Set(compiled.joints.flatMap((j) => (j.kind === 'gears' ? [j.body, j.by] : [])));
  // A cam carries what rests on it, and is no wheel.
  const cams = new Set(compiled.joints.flatMap((j) => (j.kind === 'rests' ? [j.on] : [])));
  const round = bodies.flatMap((b) => {
    const axis = b.visible && turning.has(b.id) && !geared.has(b.id) && !cams.has(b.id) ? wheelAxis(b) : undefined;
    return axis ? [{ b, axis }] : [];
  });
  // Wheels stand on one floor, on two axles or more.
  const sets = round.map(({ b, axis }) => round.filter((x) => Math.abs(x.b.min[2]! - b.min[2]!) < SAME && x.axis[0] === axis[0])).filter((s) => s.some((x) => Math.abs(x.axis[1] - s[0]!.axis[1]) > SAME));
  const wheels = sets.sort((x, y) => y.length - x.length || x[0]!.b.min[2]! - y[0]!.b.min[2]!)[0];
  if (!wheels) return undefined;
  const floor = wheels[0]!.b.min[2]!;
  const lower = bodies.filter((b) => b.visible && b.min[2]! < floor - SAME).map((b) => ({ id: b.id, by: floor - b.min[2]! })).sort((x, y) => y.by - x.by);
  return lower.length === 0 ? undefined : { wheels: wheels.map((x) => x.b.id), lower };
}

export const belowWheelsLine = (x: BelowWheels): string => `- CHECK: ${x.lower.slice(0, 3).map((l) => `${l.id} hangs ${Number(l.by.toFixed(1))} mm`).join(' and ')} lower than ${x.wheels.join(', ')}. If it should stand on those as its wheels, they are in the air: make the wheels larger, or move ${x.lower.length === 1 ? 'that part' : 'those parts'} up`;
