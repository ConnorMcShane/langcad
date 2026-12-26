// A hinge that is drawn on one side only: a wheel, a gear or a hole there, and no pin and no hole on the axis in the other part. The model
// turns, and the real part falls off.

import { shaftOf, type Compiled, type Diag } from '@cad/document';
import type { Mechanism } from './moving';
import type { BodyFacts3D } from './report';
import type { Solid } from './solid';
import { together } from './stays-on';

export function noPivot(compiled: Compiled, m: Mechanism, bodies: readonly BodyFacts3D[], solids: ReadonlyMap<string, Solid>): Diag[] {
  // A motor has its own check: off-shaft.ts.
  const motors = new Set(compiled.document.features.flatMap((f) => (f.kind === 'standardPart' && shaftOf(f) ? [f.id] : [])));
  return [...m.joints, ...(m.loops?.closing ?? []).map((c) => ({ ...c, kind: 'hinge' as const }))].flatMap((j): Diag[] => {
    const on = j.kind === 'hinge' ? j.on : undefined;
    if (j.kind !== 'hinge' || on === undefined || motors.has(on) || !solids.has(j.body)) return [];
    const k = j.line.dir.findIndex((x) => Math.abs(x) > 1 - 1e-6);
    if (k < 0) return [];
    const group = together(m, j.body, on);
    // Anything round about the axis will do, also the round end of an arm: how it is held is then for other checks.
    const round = (id: string): boolean => bodies.find((b) => b.id === id)?.round.some((r) => r.along === 'XYZ'[k] && r.at.some((p) => p.every((x, c) => c === k || Math.abs(x - j.line.point[c]!) < 0.1))) ?? false;
    const [own, rest] = [[...group].some(round), [...solids.keys()].some((id) => !group.has(id) && round(id))];
    // With neither, it is a first draft that only says that it turns.
    if (own === rest) return [];
    const without = own ? on : j.body;
    return [{
      severity: 'warning', code: 'NO_PIVOT', span: compiled.joints.find((x) => x.id === j.id)?.span ?? { start: 0, end: 0 },
      message: `the hinge '${j.id}' has nothing to turn on: there is no pin and no hole on its axis in '${without}', so nothing holds '${j.body}' there`,
      hint: `Draw what it turns on: a pin or a screw on the axis through '${j.body}' and '${on}', and a hole for it (+ sliding) in the part that turns.`,
    }];
  });
}
