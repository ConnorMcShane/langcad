// What sits on the shaft of a motor: whether the motor can turn it, and whether the shaft comes out at the far side. Both build without
// a word, and neither shows in a list of sizes.

import { shaftOf, type Compiled, type Diag } from '@cad/document';
import { dirOf } from './exploded';
import type { BodyFacts3D } from './report';

export interface OnShaft {
  /** Undefined when the motor turns nothing. */
  readonly body?: string;
  readonly motor: string;
  /** How much wider the hole is than the shaft, where it is narrowest (mm). */
  readonly play: number;
  /** How far the end of the shaft stands out of the part (mm). 0 when it ends inside. */
  readonly out: number;
}

/** A hole this much wider than the shaft is not on that shaft (mm). */
const NEAR = 1.5;
/** A press fit has about 0.1 mm. From here on the shaft slips in its hole (mm). */
const SLIPS = 0.2;

const n = (x: number): string => String(Number(x.toFixed(2)) + 0);

export function onShafts(compiled: Compiled, bodies: readonly BodyFacts3D[]): OnShaft[] {
  const motors = new Map(compiled.document.features.flatMap((f) => (f.kind === 'standardPart' && shaftOf(f) ? [[f.id, f] as const] : [])));
  const turning = compiled.joints.flatMap((j): OnShaft[] => {
    const f = j.kind === 'hinge' && j.on !== undefined ? motors.get(j.on) : undefined;
    const [motor, part] = f ? [f.id, j.body].map((id) => bodies.find((b) => b.id === id)) : [];
    const across = f && shaftOf(f)?.across;
    // On a sketch it may lean, and the numbers below are along X, Y or Z.
    if (!f || f.on || !motor || !part || !across) return [];
    const dir = dirOf(f.facing);
    const k = dir.findIndex((x) => x !== 0);
    const shaft = motor.round.find((r) => r.along === 'XYZ'[k] && Math.abs(r.diameter - across) < 0.01)?.at[0];
    if (!shaft) return [];
    // A hole that starts past the end of the shaft is for something else, such as the way in for a screwdriver.
    const tip = dir[k]! > 0 ? motor.max[k]! : motor.min[k]!;
    const reached = (at: readonly number[], long = 0): boolean => long === 0 || (tip - at[k]!) * dir[k]! + long / 2 > 0.05;
    const holes = part.round.filter((r) => r.along === 'XYZ'[k] && r.diameter > across - 0.01 && r.diameter < across + NEAR && r.at.some((p, i) => p.every((x, c) => c === k || Math.abs(x - shaft[c]!) < 0.05) && reached(p, r.long?.[i])));
    if (holes.length === 0) return [];
    const out = dir[k]! > 0 ? motor.max[k]! - part.max[k]! : part.min[k]! - motor.min[k]!;
    return [{ body: part.id, motor: motor.id, play: Math.min(...holes.map((r) => r.diameter)) - across, out: out > 0.05 ? out : 0 }];
  });
  const used = new Set(compiled.joints.flatMap((j) => ('on' in j && j.on !== undefined ? [j.on] : [])));
  return [...turning, ...[...motors].filter(([id, f]) => f.part === 'motor' && !used.has(id) && bodies.some((b) => b.id === id)).map(([motor]) => ({ motor, play: 0, out: 0 }))];
}

/** A hole that the shaft slips in: the model shows the part turning, and the real motor would turn alone. */
export function slipping(compiled: Compiled, on: readonly OnShaft[]): Diag[] {
  return on.flatMap((x): Diag[] => (x.body === undefined || x.play <= SLIPS ? [] : [{
    severity: 'warning', code: 'LOOSE_ON_SHAFT', span: compiled.steps.get(x.body)?.span ?? { start: 0, end: 0 },
    message: `the hole of '${x.body}' is ${n(x.play)} mm wider than the shaft of '${x.motor}', so one slips on the other`,
    hint: 'Make the hole the diameter of the shaft + tight, so that it is pressed on.',
  }]));
}

export const shaftLine = (x: OnShaft): string => x.body === undefined
  ? `- CHECK: ${x.motor} turns nothing. If the person asked for something that turns, a table, a wheel or a fan, that part is missing: draw it, and join it with hinge(part, on: ${x.motor}, ...)`
  : `- the shaft of ${x.motor} ${x.out > 0 ? `goes right through ${x.body} and STANDS ${n(x.out)} mm OUT of it. If something lies on that side, or it should be flat, end the hole inside the part and move the part to fit: higher, or thicker` : `ends inside ${x.body}`}`;
