// Planted-consistent sketches (ADR-009 evaluation, fixed seeds). The generator makes sketches whose planted geometry
// satisfies every constraint, so none of them may be proved conflicting. The injected families add a contradiction of
// known kind, which the exact rules must prove, and name the injected constraint.
// The full evaluation (thousands of seeds) is run with the scratch runner; this file keeps a fixed, smaller set.

import { describe, expect, test } from 'vitest';
import { loadPlanegcs } from '../src/planegcs';
import { solveSketch } from '../src/solve';
import { perturb, planted, pointCloud, rng } from './planted';

const modP = loadPlanegcs();
const DIM = new Set(['distance', 'horizontalDistance', 'verticalDistance', 'radius', 'diameter', 'angle']);

describe('planted-consistent sketches', () => {
  test('no proof of conflict at either start-perturbation level (fixed seeds)', async () => {
    const mod = await modP;
    let over = 0;
    let solvedSmall = 0;
    let total = 0;
    for (let i = 0; i < 60; i++) {
      const p = planted(520000 + i);
      const truth = solveSketch(mod, { entities: p.entities, constraints: p.constraints } as never);
      expect(truth.status === 'over').toBe(false);
      if (truth.status === 'failed') continue;
      const rnd = rng(520000 * 31 + i);
      for (const level of ['small', 'large'] as const) {
        const r = solveSketch(mod, { entities: perturb(p.entities, level, rnd, p.fixed), constraints: p.constraints } as never);
        total++;
        if (r.status === 'over') over++;
        if (level === 'small' && r.solved) solvedSmall++;
      }
    }
    expect(over).toBe(0);
    expect(total).toBeGreaterThan(100);
    expect(solvedSmall / 60).toBeGreaterThan(0.8);
  }, 300_000);
});

describe('injected contradictions of a known kind are proved and named', () => {
  test('a duplicate dimension with a different value', async () => {
    const mod = await modP;
    let proved = 0;
    let named = 0;
    let cases = 0;
    for (let seed = 530000; cases < 15 && seed < 530400; seed++) {
      const p = planted(seed);
      const cand = p.constraints.filter((c: { constraint: { kind: string } }) => DIM.has(c.constraint.kind));
      if (cand.length === 0) continue;
      const rnd = rng(seed);
      const c0 = cand[Math.floor(rnd() * cand.length)];
      const injected = { id: 'x_inject', enabled: true, constraint: { ...c0.constraint, value: c0.constraint.value * 1.15 } };
      const truth = solveSketch(mod, { entities: p.entities, constraints: p.constraints } as never);
      if (truth.status === 'over' || truth.status === 'failed') continue;
      cases++;
      const r = solveSketch(mod, { entities: p.entities, constraints: [...p.constraints, injected] } as never);
      if (r.status === 'over') proved++;
      if (r.conflicting.includes('x_inject')) named++;
    }
    expect(cases).toBe(15);
    expect(proved).toBe(15);
    expect(named).toBe(15);
  }, 300_000);

  test('a distance above or below the triangle bound through two known distances', async () => {
    const mod = await modP;
    let proved = 0;
    let named = 0;
    let cases = 0;
    for (let seed = 531000; cases < 30 && seed < 531400; seed++) {
      const g = pointCloud(seed);
      const has = (i: number, j: number) => g.edges.some(([a, b]) => (a === i && b === j) || (a === j && b === i));
      // p-r and r-q are known distances; p-q is not. The injected p-q distance is above a+b (or below |a-b|).
      const paths: { p: number; q: number; a: number; b: number }[] = [];
      for (const [r0, p0] of g.edges.flatMap(([i, j]) => [[i, j], [j, i]] as const)) {
        for (const [x, y] of g.edges) {
          if (x === r0 && y !== p0 && !has(p0, y)) paths.push({ p: p0, q: y, a: g.dist(p0, r0), b: g.dist(r0, y) });
          if (y === r0 && x !== p0 && !has(p0, x)) paths.push({ p: p0, q: x, a: g.dist(p0, r0), b: g.dist(r0, x) });
        }
      }
      if (paths.length === 0) continue;
      const pr = paths[seed % paths.length]!;
      const over = seed % 2 === 0;
      const value = over ? (pr.a + pr.b) * 1.1 : Math.abs(pr.a - pr.b) * 0.9;
      if (!(value > 0)) continue;
      const injected = { id: 'x_inject', enabled: true, constraint: { kind: 'distance', a: { entity: `p${pr.p}`, point: 'self' }, b: { entity: `p${pr.q}`, point: 'self' }, value } };
      const truth = solveSketch(mod, { entities: g.entities, constraints: g.constraints } as never);
      if (truth.status === 'over' || truth.status === 'failed') continue;
      cases++;
      const r = solveSketch(mod, { entities: g.entities, constraints: [...g.constraints, injected] } as never);
      if (r.status === 'over') proved++;
      if (r.conflicting.includes('x_inject')) named++;
    }
    expect(cases).toBe(30);
    expect(proved).toBe(30);
    expect(named).toBe(30);
  }, 300_000);
});
