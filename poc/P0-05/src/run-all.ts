// Runs every case through the custom LM solver and planegcs, on identical inputs, and prints a
// comparison. All residuals are measured with the SAME evaluator (model.ts constraintRows via
// lm-solver.ts residualVector), so the numbers are comparable regardless of solver internals.

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { allCases, chain, initialValues, layout, maxAbs, mulberry32, type SketchDef } from './model.ts';
import { solveLM, rankAnalysis, conflictSet, residualVector, type DragTerm } from './lm-solver.ts';
import * as pg from './planegcs-adapter.ts';

const REPEATS = 5;
const TRIALS = 20;
const TOL = 1e-6; // a trial counts as solved when the hard residual max is below TOL
const outDir = fileURLToPath(new URL('../', import.meta.url));

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function perturb(sk: SketchDef, rnd: () => number, amp: number): SketchDef {
  return {
    ...sk,
    points: sk.points.map((p) => ({ ...p, x: p.x + (rnd() * 2 - 1) * amp, y: p.y + (rnd() * 2 - 1) * amp })),
  };
}

function hardRows(sk: SketchDef): number {
  return sk.constraints.reduce((s, c) => s + (c.kind === 'coincident' || c.kind === 'fix' ? 2 : 1), 0);
}

async function main() {
  const mod = await pg.loadModule();
  const results: Record<string, unknown> = { generatedAt: new Date().toISOString(), node: process.version };
  const caseRecs: unknown[] = [];
  const cases = allCases();

  for (const sk of cases) {
    const lay = layout(sk);
    const v0 = initialValues(sk, lay);
    const isChain = sk.name.startsWith('chain');
    const amp = isChain ? 3 : 1.5;

    // ---- custom LM ----
    const cRuns = Array.from({ length: REPEATS + 1 }, () => solveLM(sk, lay, v0));
    cRuns.shift(); // discard warm-up
    const cRes = cRuns[0];
    const cResidual = maxAbs(residualVector(sk, lay, cRes.v).F);
    const cConf = cResidual > 1e-7 ? conflictSet(sk, lay, v0) : { consistent: true, minimal: [] as string[] };
    const cRank = cConf.consistent ? rankAnalysis(sk, lay, cRes.v) : null;

    // ---- planegcs ----
    const pTimes: number[] = [];
    const pBuild: number[] = [];
    let pFinal: pg.PgSolve | undefined;
    for (let r = 0; r < REPEATS + 1; r++) {
      const b = pg.build(mod, sk);
      const s = pg.solve(b, sk);
      if (r > 0) { pTimes.push(s.timeMs); pBuild.push(b.buildMs); }
      if (r === REPEATS) pFinal = s;
      b.gcs.destroy_gcs_module();
    }
    const pv = pg.toVector(pFinal!.values, sk, lay.n, lay.px, lay.rad);
    const pResidual = maxAbs(residualVector(sk, lay, pv).F);

    // ---- stability: same perturbed starts for both solvers ----
    const rnd = mulberry32(1234);
    let cOk = 0, pOk = 0;
    for (let t = 0; t < TRIALS; t++) {
      const ps = perturb(sk, rnd, amp);
      const pl = layout(ps);
      const cr = solveLM(ps, pl, initialValues(ps, pl));
      if (cr.maxAbsResidual < TOL) cOk++;
      const b = pg.build(mod, ps);
      const s = pg.solve(b, ps);
      const vv = pg.toVector(s.values, ps, lay.n, lay.px, lay.rad);
      if (maxAbs(residualVector(sk, lay, vv).F) < TOL) pOk++;
      b.gcs.destroy_gcs_module();
    }

    caseRecs.push({
      name: sk.name,
      variables: lay.n,
      hardRows: hardRows(sk),
      custom: {
        residualMax: cResidual,
        converged: cRes.converged,
        iterations: cRes.iterations,
        solveMsMedian: median(cRuns.map((x) => x.timeMs)),
        dofAtSolution: cRank ? cRank.dof : 'n/a (inconsistent)',
        rank: cRank ? cRank.rank : 'n/a',
        redundant: cRank ? cRank.redundant : 'not evaluated (inconsistent)',
        partiallyRedundant: cRank ? cRank.partiallyRedundant : 'not evaluated (inconsistent)',
        consistent: cConf.consistent,
        conflictMinimalSet: cConf.minimal,
        solvedFromPerturbed: `${cOk}/${TRIALS}`,
      },
      planegcs: {
        status: pFinal!.status,
        residualMax: pResidual,
        dof: pFinal!.dof,
        conflicting: pFinal!.conflicting,
        redundant: pFinal!.redundant,
        partiallyRedundant: pFinal!.partiallyRedundant,
        solveMsMedian: median(pTimes),
        buildMsMedian: median(pBuild),
        solvedFromPerturbed: `${pOk}/${TRIALS}`,
      },
    });
    console.error(`done ${sk.name}`);
  }
  results.cases = caseRecs;

  // ---- drag tests ----
  const drag: Record<string, unknown>[] = [];

  // Custom drag: pull a point to a target by adding weighted rows w*(v_i - target_i) and re-solving
  // warm-started from the previous frame. planegcs drag: temporary coordinate constraints bound to
  // sketch params, re-solved per frame (FreeCAD-style). Both use the same linear path of targets.
  function customDrag(sk: SketchDef, pid: string, target: number[], frames: number, weight: number) {
    const lay = layout(sk);
    const ix = lay.px.get(pid)!;
    let v = solveLM(sk, lay, initialValues(sk, lay)).v;
    const start = [v[ix], v[ix + 1]];
    const times: number[] = [];
    let iters = 0;
    for (let k = 1; k <= frames; k++) {
      const tx = start[0] + ((target[0] - start[0]) * k) / frames;
      const ty = start[1] + ((target[1] - start[1]) * k) / frames;
      const terms: DragTerm[] = [{ index: ix, target: tx, weight }, { index: ix + 1, target: ty, weight }];
      const r = solveLM(sk, lay, v, { drag: terms });
      v = r.v; times.push(r.timeMs); iters += r.iterations;
    }
    return {
      final: [v[ix], v[ix + 1]],
      dragError: Math.hypot(v[ix] - target[0], v[ix + 1] - target[1]),
      hardResidualMax: maxAbs(residualVector(sk, lay, v).F),
      frameMsMedian: median(times),
      itersTotal: iters,
    };
  }

  function planegcsDrag(sk: SketchDef, pid: string, target: number[], frames: number) {
    const lay = layout(sk);
    const ix = lay.px.get(pid)!;
    const b = pg.build(mod, sk, pid);
    pg.solve(b, sk);
    const start = pg.toVector(pg.readValues(b, sk), sk, lay.n, lay.px, lay.rad);
    const times: number[] = [];
    let status = -1;
    for (let k = 1; k <= frames; k++) {
      const tx = start[ix] + ((target[0] - start[ix]) * k) / frames;
      const ty = start[ix + 1] + ((target[1] - start[ix + 1]) * k) / frames;
      b.gcs.set_sketch_param('dragx', tx);
      b.gcs.set_sketch_param('dragy', ty);
      const s = pg.solve(b, sk);
      status = s.status;
      times.push(s.timeMs);
    }
    const v = pg.toVector(pg.readValues(b, sk), sk, lay.n, lay.px, lay.rad);
    b.gcs.destroy_gcs_module();
    return {
      final: [v[ix], v[ix + 1]],
      dragError: Math.hypot(v[ix] - target[0], v[ix + 1] - target[1]),
      hardResidualMax: maxAbs(residualVector(sk, lay, v).F),
      frameMsMedian: median(times),
      lastStatus: status,
    };
  }

  // (a) under-constrained rectangle (DOF 1): drag P2 towards (45, 50). x is held at 40 by the
  // vertical line and width dimension, so the closest feasible point is (40, 50).
  {
    const sk = cases[1];
    const target = [45, 50];
    drag.push({
      test: 'rect_under_drag_P2_to_45_50',
      expectedClosestFeasible: [40, 50],
      custom_w1e_3: customDrag(sk, 'P2', target, 10, 1e-3),
      custom_w1_hardpin: customDrag(sk, 'P2', target, 10, 1),
      planegcs_temporary: planegcsDrag(sk, 'P2', target, 10),
    });
  }

  // (b) 100-line chain without H/V (DOF 100): drag p50 by (+30, -20). Reachable exactly.
  {
    const sk = cases[6];
    const t50 = sk.truth!.p50;
    const target = [t50[0] + 30, t50[1] - 20];
    drag.push({
      test: 'chain100_under_drag_p50_by_30_-20',
      target,
      custom_w1e_3: customDrag(sk, 'p50', target, 20, 1e-3),
      custom_w1_hardpin: customDrag(sk, 'p50', target, 20, 1),
      planegcs_temporary: planegcsDrag(sk, 'p50', target, 20),
    });
  }
  results.drag = drag;

  // ---- scaling: 300-line chains, single solve from noisy start ----
  const scale: Record<string, unknown>[] = [];
  for (const withHV of [true, false]) {
    const sk = chain(300, withHV);
    const lay = layout(sk);
    const v0 = initialValues(sk, lay);
    const runs = [solveLM(sk, lay, v0), solveLM(sk, lay, v0), solveLM(sk, lay, v0)];
    const c = runs[0];
    const cres = maxAbs(residualVector(sk, lay, c.v).F);
    const b = pg.build(mod, sk);
    const s = pg.solve(b, sk);
    const pres = maxAbs(residualVector(sk, lay, pg.toVector(s.values, sk, lay.n, lay.px, lay.rad)).F);
    b.gcs.destroy_gcs_module();
    scale.push({
      test: `chain300_${withHV ? 'fully' : 'under'}`,
      variables: lay.n,
      customConverged: c.converged,
      customIterations: c.iterations,
      customResidualMax: cres,
      customSolveMsMedian: median(runs.map((x) => x.timeMs)),
      planegcsStatus: s.status,
      planegcsResidualMax: pres,
      planegcsDof: s.dof,
      planegcsSolveMs: s.timeMs,
    });
  }
  results.scale = scale;

  writeFileSync(outDir + 'results.json', JSON.stringify(results, null, 2));
  console.error('wrote ' + outDir + 'results.json');
}

main().catch((e) => { console.error(e); process.exit(1); });
