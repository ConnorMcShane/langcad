// Analytic gradients of every equation kind against central finite differences.
// A Record over Eq['t'] makes this fail to compile if a kind is added without a case here.

import { describe, expect, test } from 'vitest';
import { eqRows, type Row } from '../src/equations';
import { lower, type Eq, type Model } from '../src/model';
import { arc, chain, circle, con, line, pt, rectangle, sketch } from './fixtures';
import type { SketchInput } from '../src/types';

/** Model with every primitive available: 2 lines, a circle, an arc, and 8 points. */
function primitiveModel(): Model {
  const s: SketchInput = sketch(
    [
      pt('P0', 0, 0), pt('P1', 10, 1), pt('P2', 0.5, 6), pt('P3', 9, 8),
      pt('P4', 20, 3), pt('P5', -5, 4), pt('P6', -2, 4), pt('P7', -5, 7),
      line('L0', 'P0', 'P1'), line('L1', 'P2', 'P3'),
      circle('K', 'P4', 4),
      arc('A', 'P5', 'P6', 'P7'),
    ],
    [],
  );
  return lower(s);
}

/** Deterministic perturbation so that no row sits on a degenerate point (zero-length line, wrap, |.| kink). */
function genericPoint(m: Model): Float64Array {
  const x = new Float64Array(m.nVars);
  let s = 12345;
  for (let i = 0; i < m.nVars; i++) {
    s = (s * 1103515245 + 12345) >>> 0;
    const u = (s / 4294967296) * 2 - 1;
    x[i] = m.x0[i]! + 0.8 * u;
  }
  return x;
}

function dense(row: Row, n: number): Float64Array {
  const g = new Float64Array(n);
  row.cols.forEach((c, i) => {
    g[c] = (g[c] ?? 0) + (row.vals[i] ?? 0);
  });
  return g;
}

/** Max over rows and variables of |analytic - central difference|, relative to max(1, |fd|). */
function maxGradientError(m: Model, eq: Eq, x: Float64Array): number {
  const h = 1e-6;
  const rows = eqRows(m, eq, x);
  let worst = 0;
  for (let j = 0; j < m.nVars; j++) {
    const xp = Float64Array.from(x);
    const xm = Float64Array.from(x);
    xp[j] = x[j]! + h;
    xm[j] = x[j]! - h;
    const rp = eqRows(m, eq, xp);
    const rm = eqRows(m, eq, xm);
    rows.forEach((row, k) => {
      const ag = dense(row, m.nVars)[j]!;
      const fd = (rp[k]!.value - rm[k]!.value) / (2 * h);
      const err = Math.abs(ag - fd) / Math.max(1, Math.abs(fd));
      if (err > worst) worst = err;
    });
  }
  return worst;
}

// Every equation kind, built on the primitive model. Point indices come from pointIndex, lines and curves from
// their records. The map is typed over Eq['t'], so a missing kind is a compile error.
function builders(m: Model): Record<Eq['t'], () => Eq> {
  const p = (id: string) => m.pointIndex.get(id)!;
  const L = (id: string) => m.lines[m.lineIndex.get(id)!]!;
  const cv = (id: string) => m.curveIndex.get(id)!;
  return {
    coinc: () => ({ t: 'coinc', p: p('P0'), q: p('P1') }),
    hpp: () => ({ t: 'hpp', p: p('P0'), q: p('P2') }),
    vpp: () => ({ t: 'vpp', p: p('P0'), q: p('P2') }),
    par: () => ({ t: 'par', a: L('L0'), b: L('L1') }),
    perp: () => ({ t: 'perp', a: L('L0'), b: L('L1') }),
    eqlen: () => ({ t: 'eqlen', a: L('L0'), b: L('L1') }),
    eqrad: () => ({ t: 'eqrad', a: cv('K'), b: cv('A') }),
    onLine: () => ({ t: 'onLine', p: p('P2'), l: L('L0') }),
    onCurve: () => ({ t: 'onCurve', p: p('P2'), cv: cv('K') }),
    tanLine: () => ({ t: 'tanLine', l: L('L0'), cv: cv('K') }),
    tanCurves: () => ({ t: 'tanCurves', a: cv('K'), b: cv('A'), internal: false }),
    perpBis: () => ({ t: 'perpBis', p: p('P2'), a: p('P0'), b: p('P1') }),
    symLine: () => ({ t: 'symLine', p1: p('P2'), p2: p('P3'), l: L('L0') }),
    symPt: () => ({ t: 'symPt', p1: p('P2'), p2: p('P3'), c: p('P4') }),
    angle: () => ({ t: 'angle', a: L('L0'), b: L('L1'), theta: 0.7 }),
    radius: () => ({ t: 'radius', cv: cv('K'), value: 3 }),
    diameter: () => ({ t: 'diameter', cv: cv('A'), value: 7 }),
    dist: () => ({ t: 'dist', p: p('P2'), q: p('P3'), d: 5 }),
    distLine: () => ({ t: 'distLine', p: p('P2'), l: L('L0'), d: 2 }),
    hdiff: () => ({ t: 'hdiff', p: p('P2'), q: p('P3'), d: 4 }),
    vdiff: () => ({ t: 'vdiff', p: p('P2'), q: p('P3'), d: 4 }),
    fix: () => ({ t: 'fix', p: p('P2'), x: 1, y: 2 }),
    arcRules: () => ({ t: 'arcRules', cv: cv('A') }),
  };
}

describe('analytic derivatives against central differences', () => {
  const m = primitiveModel();
  const x = genericPoint(m);
  const kinds = Object.keys(builders(m)) as Eq['t'][];

  test('the primitive model covers all 23 equation kinds', () => {
    expect(kinds).toHaveLength(23);
  });

  for (const kind of kinds) {
    test(`gradient of ${kind}`, () => {
      const eq = builders(m)[kind]();
      expect(eq.t).toBe(kind);
      const err = maxGradientError(m, eq, x);
      expect(err).toBeLessThan(1e-6);
    });
  }

  test('gradient is consistent at a second, nearby point for the angle and tangency kinds', () => {
    const x2 = Float64Array.from(x, (v, i) => v + 0.05 * Math.sin(i + 1));
    for (const kind of ['angle', 'tanLine', 'tanCurves', 'par', 'perp'] as const) {
      expect(maxGradientError(m, builders(m)[kind](), x2)).toBeLessThan(1e-6);
    }
  });
});

describe('analytic derivatives on lowered constraint equations', () => {
  const sketches: [string, SketchInput][] = [
    ['rectangle', rectangle(40, 25)],
    ['chain of 6 with horizontal and vertical', chain(6, true, 1.5)],
    ['arc and circle constraints', sketch(
      [
        pt('C', 0, 0), pt('S', 5, 0), pt('E', 0, 5), arc('A', 'C', 'S', 'E'),
        pt('K', 12, 1), circle('Kc', 'K', 4), pt('L1', -3, -6), pt('L2', 9, -2),
        { id: 'Ln', kind: 'line', start: 'L1', end: 'L2' },
      ],
      [
        con({ kind: 'tangent', a: 'Ln', b: 'Kc' }, 't1'),
        con({ kind: 'radius', entity: 'A', value: 5.5 }, 'r'),
        con({ kind: 'concentric', a: 'A', b: 'Kc' }, 'cc'),
        con({ kind: 'diameter', entity: 'Kc', value: 7 }, 'd'),
      ],
    )],
  ];
  for (const [name, s] of sketches) {
    test(`every lowered equation of ${name}`, () => {
      const m = lower(s);
      const x = genericPoint(m);
      for (const e of m.eqs) {
        const err = maxGradientError(m, e.eq, x);
        expect(err, `${e.cid} (${e.eq.t})`).toBeLessThan(1e-6);
      }
    });
  }
});
