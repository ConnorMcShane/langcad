// Planted-consistent sketches (ADR-009 evaluation, fixed seeds). The generator makes sketches whose planted geometry
// satisfies every constraint, so none of them may be proved conflicting. The injected families add a contradiction of
// known kind, which the exact rules must prove, and name the injected constraint.
// The full evaluation (thousands of seeds) is run with the scratch runner; this file keeps a fixed, smaller set.

import { describe, expect, test } from 'vitest';
import { loadPlanegcs } from '../src/planegcs';
import { solveSketch } from '../src/solve';
import { perturb, planted, pointCloud, rng } from './planted';
import { findProof, type Proof } from '../src/rules';
import { build, destroy, readVariables, runSolve } from '../src/planegcs';
import { lower } from '../src/model';
import { maxResidual } from '../src/equations';
import { firstDegeneracy, normaliseSweeps, VERIFY_TOL } from '../src/geometry';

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

// Property (round 4): every proof is self-proving and minimal. The named constraints, run through the rules on their own,
// prove the same rule and set, and removing any one of them removes the proof.
function assertSelfProving(entities: unknown[], constraints: { id: string; enabled: boolean }[], proof: Proof): void {
  const named = constraints.filter((c) => c.enabled && proof.ids.includes(c.id));
  expect(named.length).toBe(proof.ids.length);
  const again = findProof({ entities, constraints: named } as never);
  expect(again).not.toBeNull();
  expect(again?.rule).toBe(proof.rule);
  expect([...(again?.ids ?? [])].sort()).toEqual([...proof.ids].sort());
  for (const c of named) {
    expect(findProof({ entities, constraints: named.filter((x) => x.id !== c.id) } as never)).toBeNull();
  }
}

// Independent check: planegcs restarts on the named constraints alone. True when some start reaches a valid solution.
async function someRestartSolves(entities: any[], named: any[], seed: number, tries: number): Promise<boolean> {
  const mod = await loadPlanegcs();
  const r = rng(seed);
  const fixed = new Set<string>(named.filter((c: any) => c.constraint.kind === 'fixed').map((c: any) => c.constraint.point.entity));
  for (let i = 0; i < tries; i++) {
    const e2 = i === 0 ? entities : perturb(entities, i % 2 ? 'large' : 'small', r, fixed);
    const model = lower({ entities: e2, constraints: named } as never);
    for (const alg of ['dogleg', 'levenberg-marquardt'] as const) {
      const b = build(mod, model);
      runSolve(b, alg);
      const v = readVariables(b, model);
      destroy(b);
      const vn = Float64Array.from(v);
      normaliseSweeps(model, vn);
      if (maxResidual(model, v) <= VERIFY_TOL && firstDegeneracy(model, vn) === null) return true;
    }
  }
  return false;
}

describe('every proof is self-proving and minimal', () => {
  const FACTORS = [0.1, 0.5, 0.8, 1.25, 2, 10];
  const EDITABLE = new Set(['distance', 'radius', 'diameter', 'horizontalDistance', 'verticalDistance']);

  test('edited planted sketches (fixed seeds)', async () => {
    let proofs = 0;
    for (let i = 0; i < 80; i++) {
      const p = planted(540000 + i);
      const rnd = rng(540000 * 7 + i);
      const dims = p.constraints.filter((c: { constraint: { kind: string; value?: number } }) => EDITABLE.has(c.constraint.kind) && c.constraint.value !== 0);
      if (dims.length === 0) continue;
      const c0 = dims[Math.floor(rnd() * dims.length)] as { id: string; constraint: { value: number } };
      const f = FACTORS[Math.floor(rnd() * FACTORS.length)]!;
      const cons = p.constraints.map((c: { id: string; constraint: { value?: number } }) =>
        c.id === c0.id ? { ...c, constraint: { ...c.constraint, value: c0.constraint.value * f } } : c,
      );
      const proof = findProof({ entities: p.entities, constraints: cons } as never);
      if (!proof) continue;
      proofs++;
      assertSelfProving(p.entities, cons as never, proof);
      const named = (cons as { id: string }[]).filter((c) => proof.ids.includes(c.id));
      expect(await someRestartSolves(p.entities, named, 550000 + i, 12)).toBe(false);
    }
    expect(proofs).toBeGreaterThan(0);
  });

  test('injected duplicate dimensions (fixed seeds)', () => {
    let proofs = 0;
    for (let i = 0; i < 60; i++) {
      const p = planted(541000 + i);
      const rnd = rng(541000 * 7 + i);
      const dims = p.constraints.filter((c: { constraint: { kind: string; value?: number } }) => EDITABLE.has(c.constraint.kind) && c.constraint.value !== 0);
      if (dims.length === 0) continue;
      const c0 = dims[Math.floor(rnd() * dims.length)] as { constraint: { value: number } & Record<string, unknown> };
      const delta = (rnd() < 0.5 ? -1 : 1) * (0.02 + 0.28 * rnd());
      const injected = { id: 'x_inject', enabled: true, constraint: { ...c0.constraint, value: c0.constraint.value * (1 + delta) } };
      const cons = [...p.constraints, injected];
      const proof = findProof({ entities: p.entities, constraints: cons } as never);
      expect(proof).not.toBeNull();
      if (!proof) continue;
      proofs++;
      expect(proof.ids).toContain('x_inject');
      assertSelfProving(p.entities, cons as never, proof);
    }
    expect(proofs).toBeGreaterThan(0);
  });
});
