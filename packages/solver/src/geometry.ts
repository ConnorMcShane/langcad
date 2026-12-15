// Geometry validity. A solution (or a drag frame) is only usable when no line has collapsed, no circle or arc has
// lost its radius, and every arc runs counter-clockwise from its start to its end through a sweep strictly between
// 0 and 2 pi. Anything else is a degenerate configuration: the solver may satisfy the equations there, but the user
// does not get a shape.
//
// Arc sweep is the variable difference (end angle - start angle). Points depend only on cos and sin of the angles,
// so adding whole turns to the end angle moves nothing; `normaliseSweeps` uses that to put the sweep in [0, 2 pi).
// During a drag the sweep is NOT normalised: passing through zero or through 2 pi shows up as a value outside the
// range, and that is a flip.

import type { Model } from './model';

/** mm: shortest line, smallest circle or arc radius that still counts as geometry. */
export const MIN_SIZE = 1e-6;
/** rad: smallest arc sweep that still counts as an arc. */
export const MIN_SWEEP = 1e-6;
/** Acceptance threshold for residuals at a returned solution: mm for lengths, radians for angles, dimensionless for ratios. */
export const VERIFY_TOL = 1e-6;

const TWO_PI = 2 * Math.PI;

/** Maps an angle difference to [0, 2 pi). */
export function wrapTurn(a: number): number {
  return a - TWO_PI * Math.floor(a / TWO_PI);
}

/** Puts every arc's sweep in [0, 2 pi) by moving its end angle by whole turns. Points do not change. */
export function normaliseSweeps(m: Model, v: Float64Array): void {
  for (const c of m.curves) {
    if (c.kind !== 'arc') continue;
    v[c.aei] = v[c.asi]! + wrapTurn(v[c.aei]! - v[c.asi]!);
  }
}

export interface Degeneracy {
  /** Id of the entity that collapsed or flipped. */
  readonly id: string;
  /** Plain description, used in diagnostics. */
  readonly what: string;
}

/** The first line, circle or arc that is degenerate in the variable vector `v`, or null when all are valid. */
export function firstDegeneracy(m: Model, v: Float64Array): Degeneracy | null {
  for (const l of m.lines) {
    const a = m.points[l.a]!, b = m.points[l.b]!;
    const len = Math.hypot(v[b.xi]! - v[a.xi]!, v[b.xi + 1]! - v[a.xi + 1]!);
    if (!(len >= MIN_SIZE)) return { id: l.id, what: `has collapsed to zero length (${len.toExponential(1)} mm)` };
  }
  for (const c of m.curves) {
    const r = v[c.r]!;
    if (!(r >= MIN_SIZE)) return { id: c.id, what: `has collapsed to a radius of ${r.toExponential(1)} mm` };
    if (c.kind === 'arc') {
      const sw = v[c.aei]! - v[c.asi]!;
      if (!(sw >= MIN_SWEEP && sw <= TWO_PI - MIN_SWEEP)) {
        return { id: c.id, what: `has flipped: its sweep counter-clockwise from start to end is ${(sw * 180 / Math.PI).toFixed(2)} degrees` };
      }
    }
  }
  return null;
}
