// A round part in a hole of exactly its own size. It looks right and nothing overlaps, and the printed parts do not go together.

import type { Compiled, Diag } from '@cad/document';
import type { BodyFacts3D } from './report';
import type { Solid, V3 } from './solid';

/** Less than this between them is no play (mm, across). The tightest fit of the language is 0.1. */
const NONE = 0.05;
/** How far beside the common surface it is looked for material (mm). */
const BESIDE = 0.12;
const STEPS = 12;
const ROUND = 8;

const n = (x: number): string => String(Number(x.toFixed(2)) + 0);

export function withoutPlay(compiled: Compiled, made: readonly BodyFacts3D[], solids: ReadonlyMap<string, Solid>): Diag[] {
  const out: Diag[] = [];
  const parts = made.filter((b) => solids.has(b.id));
  for (const [i, a] of parts.entries()) for (const b of parts.slice(i + 1)) {
    const [sa, sb] = [solids.get(a.id)!, solids.get(b.id)!];
    if ([0, 1, 2].some((k) => sa.min[k]! > sb.max[k]! || sb.min[k]! > sa.max[k]!)) continue;
    const found = a.round.flatMap((ra) => b.round.flatMap((rb) => {
      const k = 'XYZ'.indexOf(ra.along);
      if (ra.along.length !== 1 || ra.along !== rb.along || Math.abs(ra.diameter - rb.diameter) >= NONE) return [];
      const at = ra.at.find((p) => rb.at.some((q) => p.every((x, c) => c === k || Math.abs(x - q[c]!) < NONE)));
      if (!at) return [];
      const pin = pinOf(sa, sb, at, k, ra.diameter / 2);
      return pin === undefined ? [] : [{ diameter: ra.diameter, pin: pin === 0 ? a.id : b.id, hole: pin === 0 ? b.id : a.id }];
    }))[0];
    if (!found) continue;
    out.push({
      severity: 'warning', code: 'NO_PLAY', span: compiled.steps.get(found.hole)?.span ?? { start: 0, end: 0 },
      message: `'${found.pin}' is ${n(found.diameter)} mm across, and so is the hole in '${found.hole}' that it goes into: printed parts of one size do not go together`,
      hint: `Make the hole wider: ${n(found.diameter)} mm + tight when it is pressed in, + sliding when it moves, + loose when it only has to pass.`,
    });
  }
  return out;
}

/** Which of the two fills the hole of the other, somewhere along the axis: 0, 1, or neither. */
function pinOf(a: Solid, b: Solid, at: V3, k: number, r: number): 0 | 1 | undefined {
  const [from, to] = [Math.max(a.min[k]!, b.min[k]!), Math.min(a.max[k]!, b.max[k]!)];
  const u = (k + 1) % 3;
  for (let s = 0; s < STEPS; s++) {
    const z = from + ((s + 0.5) / STEPS) * (to - from);
    const all = (solid: Solid, radius: number, full: boolean): boolean => {
      for (let i = 0; i < ROUND; i++) {
        const w = ((i + 0.37) / ROUND) * 2 * Math.PI;
        const p = [0, 1, 2].map((c) => (c === k ? z : at[c]! + radius * (c === u ? Math.cos(w) : Math.sin(w)))) as unknown as V3;
        if (solid.has(p) !== full) return false;
      }
      return true;
    };
    const [inner, outer] = [r - BESIDE, r + BESIDE];
    if (all(a, inner, true) && all(b, outer, true) && all(b, inner, false)) return 0;
    if (all(b, inner, true) && all(a, outer, true) && all(a, inner, false)) return 1;
  }
  return undefined;
}
