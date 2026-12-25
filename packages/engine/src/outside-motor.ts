// An arm that is a plate with its motor hanging on the outside. It builds and it moves, but it looks cut from a sheet, and the motor and
// its cable are in the way. The motor of an arm belongs inside it.

import type { Compiled } from '@cad/document';
import { dirOf } from './exploded';
import type { BodyFacts3D } from './report';

export interface OutsideMotor {
  readonly motor: string;
  readonly arm: string;
  /** How thick the arm is along the shaft (mm). */
  readonly thick: number;
}

/** A part that takes in less than this much of the length of its motor is a plate that carries it. */
const INSIDE = 0.5;

/** The motors that ride on a moving part which is a plate. A motor on a part that stands still may show: it is a mount. */
export function outsideMotors(compiled: Compiled, bodies: readonly BodyFacts3D[]): OutsideMotor[] {
  const facts = new Map(bodies.map((b) => [b.id, b]));
  const moves = new Set(compiled.joints.flatMap((j) => (j.kind === 'hinge' || j.kind === 'slider' ? [j.body] : [])));
  return compiled.document.features.flatMap((f): OutsideMotor[] => {
    // On a sketch it may lean, and the faces below are square to an axis.
    if (f.kind !== 'standardPart' || f.part !== 'motor' || f.on) return [];
    const held = compiled.joints.find((j) => j.kind === 'fixed' && j.body === f.id);
    const arm = held?.kind === 'fixed' && moves.has(held.on) ? facts.get(held.on) : undefined;
    const motor = facts.get(f.id);
    if (!arm || !motor) return [];
    const k = dirOf(f.facing).findIndex((x) => x !== 0);
    // The two ends of its first extrude say how thick it is: its box also counts a pin or a hub that stands out of it.
    const ends = ['top', 'bottom'].map((end) => arm.flat.find((x) => x.name === `${arm.id}.${end}` && x.looks.includes('XYZ'[k]!)));
    if (!ends[0] || !ends[1]) return [];
    const thick = Math.abs(ends[0].at - ends[1].at);
    return thick < INSIDE * (motor.max[k]! - motor.min[k]!) ? [{ motor: f.id, arm: arm.id, thick }] : [];
  });
}

export const outsideLine = (x: OutsideMotor): string => `- CHECK: ${x.arm} is a plate of ${Number(x.thick.toFixed(1))} mm with ${x.motor} on the outside. Unless the request asks for plates, make it a hollow, rounded arm with the motor and its cable inside and a cover on it: recipe motor-inside-an-arm shows how`;
