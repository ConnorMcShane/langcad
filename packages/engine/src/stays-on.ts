// Whether a part that turns on a pin stays on it. A wheel on a plain stub turns in every check, and falls off when the thing is lifted.

import { MOTORS, type Compiled, type Diag } from '@cad/document';
import { canLeave, type PartHint, type Way } from './exploded';
import type { Mechanism } from './moving';
import type { BodyFacts3D } from './report';
import type { Solid } from './solid';

/** A pin and the hole it turns in may differ by this much (mm). */
const PLAY = 1.5;

/** A part with everything that is attached to it, and to that. */
function together(m: Mechanism, body: string, not: string): Set<string> {
  const out = new Set([body]);
  for (let grown = true; grown; ) {
    grown = false;
    for (const j of m.joints) {
      if (j.kind !== 'fixed' || out.has(j.body) === out.has(j.on)) continue;
      const next = out.has(j.body) ? j.on : j.body;
      if (next === not) continue;
      out.add(next);
      grown = true;
    }
  }
  return out;
}

export function slidesOff(compiled: Compiled, m: Mechanism, bodies: readonly BodyFacts3D[], solids: ReadonlyMap<string, Solid>, hints: ReadonlyMap<string, PartHint>): Diag[] {
  const motors = new Set(compiled.document.features.flatMap((f) => (f.kind === 'standardPart' && f.part === 'motor' && MOTORS[f.size] ? [f.id] : [])));
  /** The parts that slide off, by the part they are on. */
  const loose = new Map<string, { readonly body: string; readonly ways: readonly Way[] }[]>();
  for (const j of m.joints) {
    // What sits on a motor is pressed on its shaft. On an upright pin the weight of the part holds it.
    if (j.kind !== 'hinge' || j.on === undefined || motors.has(j.on)) continue;
    const { dir, point } = j.line;
    const k = dir.findIndex((x) => Math.abs(x) > 1 - 1e-6);
    if (k !== 0 && k !== 1) continue;
    const group = together(m, j.body, j.on);
    const others = [...solids.keys()].filter((id) => !group.has(id));
    const onAxis = (id: string): number[] => bodies.find((b) => b.id === id)!.round.flatMap((r) => (r.along === 'XYZ'[k] && r.at.some((p) => p.every((x, c) => c === k || Math.abs(x - point[c]!) < 0.05)) ? [r.diameter] : []));
    const pins = others.flatMap(onAxis);
    // Without a pin in a hole, the program only says that it turns, and not how it is held.
    if (![...group].filter((id) => solids.has(id)).flatMap(onAxis).some((d) => pins.some((p) => Math.abs(p - d) < PLAY))) continue;
    const ways = (['', '-'] as const).map((s) => `${s}${'XY'[k]}` as Way).filter((way) => [...group].every((a) => !solids.has(a) || others.every((b) => canLeave(solids.get(a)!, solids.get(b)!, way, Math.max(hints.get(a)?.bite ?? 0, hints.get(b)?.bite ?? 0)))));
    if (ways.length > 0) loose.set(j.on, [...(loose.get(j.on) ?? []), { body: j.body, ways }]);
  }
  return [...loose].map(([on, parts]): Diag => ({
    severity: 'warning', code: 'SLIDES_OFF', span: compiled.steps.get(parts[0]!.body)?.span ?? { start: 0, end: 0 },
    message: `nothing keeps ${parts.map((p) => `'${p.body}'`).join(', ')} on '${on}': ${parts.length === 1 ? 'it slides' : 'they slide'} off along the axis, towards ${[...new Set(parts.flatMap((p) => p.ways))].join(' and ')}`,
    hint: 'Give it a stop: a cap that is a part of its own, with a pin or a hole that is pressed on (+ tight) and attach(...), or a screw with a washer in the end of the pin. Or let the axle turn in the other part, with a wheel pressed on each end.',
  }));
}
