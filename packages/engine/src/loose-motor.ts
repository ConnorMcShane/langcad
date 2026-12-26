// A motor that turns something, and that nothing holds. In the model it stays where it was put. The real one turns itself round, and
// the part on its shaft stands still.

import { shaftOf, type Compiled, type Diag } from '@cad/document';
import { canLeave, touches, type PartHint } from './exploded';
import { WAYS } from './laid-on';
import { AT_REST, posesOf, type Mechanism } from './moving';
import type { Solid } from './solid';
import { together } from './stays-on';

export function looseMotors(compiled: Compiled, m: Mechanism, solids: ReadonlyMap<string, Solid>, hints: ReadonlyMap<string, PartHint>): Diag[] {
  return compiled.document.features.flatMap((f): Diag[] => {
    if (f.kind !== 'standardPart' || f.part !== 'motor' || !shaftOf(f) || !solids.has(f.id)) return [];
    const turns = m.joints.filter((j) => j.kind === 'hinge' && j.on === f.id).map((j) => j.body);
    // How it is fixed is said, or there is nothing yet that it turns.
    if (turns.length === 0 || m.joints.some((j) => j.kind === 'fixed' && (j.body === f.id || j.on === f.id))) return [];
    const motor = solids.get(f.id)!;
    if ([...solids].some(([id, s]) => hints.get(id)?.thick && touches(motor, s))) return [];
    // Shut in by the parts round it, it needs no screws. What it turns does not hold it.
    const driven = new Set(turns.flatMap((id) => [...together(m, id, f.id)]));
    // Nor does what goes along through teeth or rods, such as the jaws over the servo of a gripper.
    for (const d of m.drives) if (driven.has(d.body)) {
      for (const v of [0.31, 0.77]) for (const [id, pose] of posesOf(m, new Map([[d.id, d.from + v * (d.to - d.from)]]))) if (pose.some((x, i) => Math.abs(x - AT_REST[i]!) > 1e-6)) driven.add(id);
    }
    const others = [...solids].filter(([id]) => id !== f.id && !driven.has(id) && !hints.get(id)?.bends);
    const bite = hints.get(f.id)?.bite ?? 0;
    if (others.length === 0 || !WAYS.some((way) => others.every(([, s]) => canLeave(motor, s, way, bite)))) return [];
    return [{
      severity: 'warning', code: 'MOTOR_LOOSE', span: compiled.steps.get(f.id)?.span ?? { start: 0, end: 0 },
      message: `nothing holds the motor '${f.id}': no screw is in it, and it is attached to nothing, so it can come out, or turn itself in place of '${turns[0]}'`,
      hint: `Let a part carry it: a wall or a plate at its screw holes, with a hole for each screw. Add the screws with screw(...), and attach(${f.id}, to: that part).`,
    }];
  });
}
