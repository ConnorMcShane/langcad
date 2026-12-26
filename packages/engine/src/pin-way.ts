// A hinge with a hole in both of its parts is meant for a pin. The hole of one part is easily drawn, and something else of the same two
// parts left standing in its line: the pin then never goes in. It shows in no size and in no collision, because no pin is drawn.

import type { Compiled, Diag } from '@cad/document';
import type { Mechanism } from './moving';
import type { BodyFacts3D } from './report';
import type { Solid } from './solid';

type V3 = readonly [number, number, number];

/** Two holes are for one pin when they differ no more than this, and a pin is no thicker than the second (mm). */
const ALIKE = 0.8;
const THICKEST = 12;
const NEAR = 0.1;
const ROUND = 12;
/** Points along the way are no further apart than this (mm). */
const STEP = 0.5;

const n = (x: number): string => String(Number(x.toFixed(1)) + 0);

export function pinWays(compiled: Compiled, mechanism: Mechanism, bodies: readonly BodyFacts3D[], solids: ReadonlyMap<string, Solid>): Diag[] {
  return [...mechanism.joints, ...(mechanism.loops?.closing ?? []).map((c) => ({ ...c, kind: 'hinge' as const }))].flatMap((j): Diag[] => {
    if (j.kind !== 'hinge' || j.on === undefined) return [];
    const k = j.line.dir.findIndex((x) => Math.abs(x) > 1 - 1e-6);
    if (k < 0) return [];
    const spot = (z: number, radius: number, w: number): V3 => [0, 1, 2].map((c) => (c === k ? z : j.line.point[c]! + radius * (c === (k + 1) % 3 ? Math.cos(w) : Math.sin(w)))) as unknown as V3;
    const ring = (solid: Solid, z: number, d: number): V3 | undefined => Array.from({ length: ROUND }, (_, i) => spot(z, 0.4 * d, ((i + 0.37) / ROUND) * 2 * Math.PI)).find((p) => solid.has(p));
    const holes = [j.body, j.on].flatMap((id) => {
      const [b, solid] = [bodies.find((x) => x.id === id), solids.get(id)];
      if (!b || !solid) return [];
      return b.round.flatMap((r) => (r.along === 'XYZ'[k] && r.diameter <= THICKEST ? r.at.filter((p) => p.every((x, c) => c === k || Math.abs(x - j.line.point[c]!) < NEAR) && !ring(solid, p[k]!, r.diameter)).map((p) => ({ id, d: r.diameter, z: p[k]! })) : []));
    }).sort((a, b) => a.z - b.z);
    // A pin that is drawn is looked at by the check for parts that are in each other.
    if (holes.some((h) => [...solids].some(([id, s]) => id !== j.body && id !== j.on && ring(s, h.z, h.d)))) return [];
    // Only from a hole of the one part to the next hole of the other: two short pins at the ends need no way between them.
    for (const [i, a] of holes.entries()) {
      const b = holes[i + 1];
      if (!b || a.id === b.id || Math.abs(a.d - b.d) > ALIKE) continue;
      const d = Math.min(a.d, b.d);
      const steps = Math.max(2, Math.ceil((b.z - a.z) / STEP));
      const met = Array.from({ length: steps - 1 }, (_, s) => a.z + ((s + 1) / steps) * (b.z - a.z)).flatMap((z) => [a.id, b.id].flatMap((id) => (ring(solids.get(id)!, z, d) ? [{ id, z }] : [])));
      if (met.length === 0) continue;
      const id = met[0]!.id;
      const own = met.filter((m) => m.id === id).map((m) => m.z);
      const axis = 'xyz'[k]!;
      return [{
        severity: 'warning', code: 'PIN_BLOCKED', span: compiled.joints.find((x) => x.id === j.id)?.span ?? { start: 0, end: 0 },
        message: `no pin goes through the hinge '${j.id}': '${j.body}' and '${j.on}' both have a hole of about ${n(d)} mm on its axis, and '${id}' stands in the line between them, near ${axis} ${n(own[0]!)} to ${n(own.at(-1)!)}`,
        hint: `Cut the hole for the pin through '${id}' along its whole length, after everything that was joined to it, or move the axis clear of the rest of '${id}'.`,
      }];
    }
    return [];
  });
}
