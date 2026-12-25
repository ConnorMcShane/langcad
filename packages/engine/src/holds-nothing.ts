// A screw whose head lies on nothing: its place is off, or the part it holds is somewhere else. It builds without a word, and the
// exploded view and the guide draw it as if it belonged there.

import { METRIC_SETS, isoMetricHole, type Compiled, type Diag } from '@cad/document';
import { acrossOf, dirOf, type PartHint } from './exploded';
import type { Solid, V3 } from './solid';

const ROUND = 16;
/** A gap this small is a drawing with a little play (mm). */
const NEAR = 0.6;

/** `solids` are the parts that show. With a part that is hidden nothing is said: it may be what the screw holds. Nor of bought parts alone. */
export function holdNothing(compiled: Compiled, solids: ReadonlyMap<string, Solid>, hints: ReadonlyMap<string, PartHint>): Diag[] {
  return compiled.document.features.flatMap((f): Diag[] => {
    if (f.kind !== 'standardPart' || f.part !== 'screw' || f.suppressed || !solids.has(f.id)) return [];
    const hole = isoMetricHole(f.size);
    const others = [...solids].filter(([id]) => id !== f.id).map(([, s]) => s);
    if (!hole || others.length === 0) return [];
    const out = hints.get(f.id)?.dir ?? dirOf(f.facing);
    const [u, v] = acrossOf(out);
    const half = METRIC_SETS[f.size]![f.head ?? 'socket'].across / 2;
    /** Whether a part has something at one of these distances from the middle line, somewhere round it, this deep below the head. */
    const meets = (o: V3, deep: number, radii: readonly number[]): boolean => radii.some((r) => Array.from({ length: ROUND }, (_, i) => ((i + 0.37) / ROUND) * 2 * Math.PI).some((w) => {
      const p = [0, 1, 2].map((c) => o[c]! - out[c]! * deep + r * (u[c]! * Math.cos(w) + v[c]! * Math.sin(w))) as unknown as V3;
      return others.some((s) => s.has(p));
    }));
    // The hole may be wide, as in the ears of a motor. A head that is sunk lies on the side of its cone, so there it is looked for lower down too.
    const under = [0.1, 0.5, 0.9].map((x) => hole.nominal / 2 + x * (half - hole.nominal / 2));
    const depths = f.head === 'countersunk' ? [NEAR, hole.nominal / 2, hole.nominal] : [0.1, NEAR];
    // A set screw holds by its thread, and its head stands off.
    const long = hints.get(f.id)?.long ?? 0;
    const rests = (o: V3): boolean => depths.some((d) => meets(o, d, under)) || [0.2, 0.4, 0.6, 0.8, 0.95].some((x) => meets(o, x * long, [hole.nominal / 2 + 0.1]));
    const loose = (hints.get(f.id)?.places ?? []).filter((o) => !rests(o));
    if (loose.length === 0) return [];
    const where = loose.slice(0, 4).map((o) => `(${o.map((x) => Number(x.toFixed(2)) + 0).join(', ')})`).join(', ');
    return [{ severity: 'warning', code: 'HOLDS_NOTHING', message: `the head of the screw '${f.id}' at ${where} lies on nothing`, span: compiled.steps.get(f.id)?.span ?? { start: 0, end: 0 }, hint: 'at: is the middle of the face that the head lies on, and facing: is the way the head stands out of that face.' }];
  });
}
