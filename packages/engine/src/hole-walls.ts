// A hole that leaves next to nothing between itself and the outside of the part, or the next hole. It is drawn and built without a
// word, and a printer then leaves the wall out, or it breaks at the first screw.

import type { Compiled, Diag } from '@cad/document';
import type { BodyFacts3D } from './report';
import type { Solid, V3 } from './solid';

/** Two lines of a common 0.4 mm nozzle (mm). */
export const THINNEST = 0.8;
/** Larger round openings are the shape of a part, not a hole in it (mm). */
const LARGEST = 30;
const ROUND = 48;
const STEP = 0.05;

const n = (x: number, d = 1): string => String(Number(x.toFixed(d)) + 0);

export function thinHoleWalls(compiled: Compiled, made: readonly BodyFacts3D[], solids: ReadonlyMap<string, Solid>): Diag[] {
  return made.flatMap((b): Diag[] => {
    const solid = solids.get(b.id);
    if (!solid) return [];
    const thin = b.round.flatMap((r) => {
      const k = 'XYZ'.indexOf(r.along);
      if (r.along.length !== 1 || r.diameter > LARGEST) return [];
      return r.at.flatMap((at) => {
        const full = (radius: number, i: number): boolean => {
          const w = ((i + 0.37) / ROUND) * 2 * Math.PI;
          return solid.has([0, 1, 2].map((c) => (c === k ? at[k]! + 0.013 : at[c]! + radius * (c === (k + 1) % 3 ? Math.cos(w) : Math.sin(w)))) as unknown as V3);
        };
        const ways = Array.from({ length: ROUND }, (_, i) => i);
        // A hole: empty inside, with material all round it. The round corner of a pocket has none on its open side.
        const [inside, outside] = [r.diameter / 2 - STEP, r.diameter / 2 + STEP];
        if (inside <= 0 || ways.some((i) => full(inside / 2, i) || full(inside, i)) || ways.some((i) => !full(outside, i))) return [];
        const wall = Math.min(...ways.map((i) => {
          for (let s = 2; s * STEP <= THINNEST; s++) {
            if (full(r.diameter / 2 + s * STEP, i)) continue;
            let [some, none] = [(s - 1) * STEP, s * STEP];
            for (let half = 0; half < 5; half++) {
              const t = (some + none) / 2;
              if (full(r.diameter / 2 + t, i)) some = t;
              else none = t;
            }
            return some;
          }
          return Infinity;
        }));
        // A wall of just that size is meant.
        return wall < THINNEST - 0.02 ? [{ at, wall, diameter: r.diameter }] : [];
      });
    });
    if (thin.length === 0) return [];
    const worst = thin.reduce((x, y) => (y.wall < x.wall ? y : x));
    return [{
      severity: 'warning', code: 'THIN_WALL', span: compiled.steps.get(b.id)?.span ?? { start: 0, end: 0 },
      message: `the hole of ${n(worst.diameter, 2)} mm at (${worst.at.map((x) => n(x, 2)).join(', ')}) leaves a wall of only about ${n(worst.wall)} mm in '${b.id}'${thin.length > 1 ? `, and ${thin.length - 1} more ${thin.length === 2 ? 'hole does' : 'holes do'} so` : ''}`,
      hint: `Less than ${THINNEST} mm does not print well and breaks. Move the hole away from the edge or from the next opening, make it smaller, or give the part more material there: 1.6 mm or more is good.`,
    }];
  });
}
