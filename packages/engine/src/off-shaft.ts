// A part that is joined to a motor, and begins beyond the end of its shaft. In the model it turns, and in the hand nothing turns it.
// No size and no collision shows it: the two only stand near each other.

import { shaftOf, type Compiled, type Diag } from '@cad/document';
import { dirOf } from './exploded';
import type { Mechanism } from './moving';
import type { BodyFacts3D } from './report';
import type { Solid } from './solid';
import { together } from './stays-on';

type V3 = readonly [number, number, number];

/** A horn, a hub or a coupling reaches this far from the shaft, and is often not drawn (mm). */
const ROUND_IT = 12;
/** Beyond the end of the shaft a part is looked for this far (mm). */
const FAR = 40;
const STEP = 0.1;

const n = (x: number): string => String(Number(x.toFixed(1)) + 0);

export function offShaft(compiled: Compiled, m: Mechanism, bodies: readonly BodyFacts3D[], solids: ReadonlyMap<string, Solid>): Diag[] {
  const motors = new Map(compiled.document.features.flatMap((f) => (f.kind === 'standardPart' && shaftOf(f) && !f.on ? [[f.id, f] as const] : [])));
  return m.joints.flatMap((j): Diag[] => {
    const f = j.kind === 'hinge' && j.on !== undefined ? motors.get(j.on) : undefined;
    const motor = f && bodies.find((b) => b.id === f.id);
    const across = f && shaftOf(f)?.across;
    if (!f || !motor || !across || j.kind !== 'hinge' || !solids.has(j.body)) return [];
    const dir = dirOf(f.facing);
    const k = dir.findIndex((x) => x !== 0);
    const way = dir[k]!;
    const round = motor.round.find((r) => r.along === 'XYZ'[k] && Math.abs(r.diameter - across) < 0.01);
    const shaft = round?.at[0];
    // Another line than that of the shaft: the motor only carries what turns there.
    if (!shaft || Math.abs(Math.abs(j.line.dir[k]!) - 1) > 1e-6 || j.line.point.some((x, c) => c !== k && Math.abs(x - shaft[c]!) > 0.1)) return [];
    const tip = way > 0 ? motor.max[k]! : motor.min[k]!;
    const long = round.long?.[0] ?? 2 * Math.abs(tip - shaft[k]!);
    const at = (z: number): V3[] => [0.1, across / 2 + 0.3, across / 2 + 1, across / 2 + 2.5, across / 2 + 5, across / 2 + ROUND_IT].flatMap((r) => Array.from({ length: 12 }, (_, i) => {
      const w = ((i + 0.37) / 12) * 2 * Math.PI;
      return [0, 1, 2].map((c) => (c === k ? z : shaft[c]! + r * (c === (k + 1) % 3 ? Math.cos(w) : Math.sin(w)))) as unknown as V3;
    }));
    const group = together(m, j.body, f.id);
    // What holds the motor stands still beside the shaft. Any other part on it may be what carries this one along.
    const still = together(m, f.id, j.body);
    const others = [...solids].filter(([id]) => !still.has(id)).map(([, s]) => s);
    for (let d = 0.05; d < long; d += STEP) if (at(tip - way * d).some((p) => others.some((s) => s.has(p)))) return [];
    const own = [...group].flatMap((id) => solids.get(id) ?? []);
    let gap: number | undefined;
    for (let d = 0.05; d < FAR && gap === undefined; d += STEP) {
      const points = at(tip + way * d);
      if (points.some((p) => own.some((s) => s.has(p)))) gap = d - 0.05;
      else if (points.some((p) => others.some((s) => s.has(p)))) return [];
    }
    if (gap === undefined) return [];
    return [{
      severity: 'warning', code: 'OFF_SHAFT', span: compiled.joints.find((x) => x.id === j.id)?.span ?? { start: 0, end: 0 },
      message: `the shaft of '${f.id}' does not reach '${j.body}': it ends ${gap < 0.25 ? 'where' : `${n(gap)} mm before`} '${j.body}' begins, so the motor turns nothing`,
      hint: `Move '${j.body}' over the shaft, or the motor towards it, by ${n(gap + Math.min(4, long * 0.8))} mm or more, and cut a hole for the shaft in it: its diameter ${n(across)} mm + tight.`,
    }];
  });
}
