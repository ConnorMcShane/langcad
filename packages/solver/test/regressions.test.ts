// Regression tests for the P0-25 review items, plus a seeded randomised test. Every result is checked against the
// independent residuals in independent.ts, not against the solver's own equations.

import { describe, expect, test } from 'vitest';
import { beginDrag } from '../src/drag';
import { createSolver } from '../src/solver';
import { SolverHost } from '../src/host';
import { loadPlanegcs } from '../src/planegcs';
import { solveSketch } from '../src/solve';
import { validateSketch, isValid } from '../src/validate';
import type { DragFrame, Point2, SketchConstraint, SketchEntity, SketchInput, SolveResult } from '../src/types';
import { arc, chain, circle, con, line, pt, rectangle, sketch } from './fixtures';
import { maxIndependent, type Geometry } from './independent';

const modP = loadPlanegcs();
const P = (id: string) => ({ entity: id, point: 'self' as const });
const MIN_RADIUS = 1e-6;

/** Slot: arcs R (right, centre C2) and Lf (left, centre C1) joined by tangent lines T (top) and B (bottom). */
function slot(opts: { radiusDim: boolean; equal: boolean; dims: boolean }): SketchInput {
  const ents: SketchEntity[] = [
    pt('C1', 0.4, -0.3), pt('C2', 40.6, 0.5),
    pt('P1', 0.4 + 10 * Math.cos(97 * Math.PI / 180), -0.3 + 10 * Math.sin(97 * Math.PI / 180)),
    pt('P4', 0.4 + 10 * Math.cos(-97 * Math.PI / 180), -0.3 + 10 * Math.sin(-97 * Math.PI / 180)),
    pt('P2', 40.6 + 10 * Math.cos(88 * Math.PI / 180), 0.5 + 10 * Math.sin(88 * Math.PI / 180)),
    pt('P3', 40.6 + 10 * Math.cos(-88 * Math.PI / 180), 0.5 + 10 * Math.sin(-88 * Math.PI / 180)),
    line('T', 'P1', 'P2'), line('B', 'P3', 'P4'),
    arc('R', 'C2', 'P2', 'P3'), arc('Lf', 'C1', 'P4', 'P1'),
  ];
  const cs = [
    con({ kind: 'tangent', a: 'T', b: 'R' }, 't1'), con({ kind: 'tangent', a: 'R', b: 'B' }, 't2'),
    con({ kind: 'tangent', a: 'B', b: 'Lf' }, 't3'), con({ kind: 'tangent', a: 'Lf', b: 'T' }, 't4'),
    con({ kind: 'horizontal', line: 'T' }, 'h1'), con({ kind: 'horizontal', line: 'B' }, 'h2'),
  ];
  if (opts.radiusDim) cs.push(con({ kind: 'radius', entity: 'R', value: 10 }, 'rR'));
  if (opts.equal) cs.push(con({ kind: 'equal', a: 'R', b: 'Lf' }, 'eq'));
  if (opts.dims) {
    cs.push(con({ kind: 'fixed', point: P('C1') }, 'fC1'));
    cs.push(con({ kind: 'horizontalDistance', a: P('C1'), b: P('C2'), value: 40 }, 'dC'));
  }
  return sketch(ents, cs);
}

function geometryOf(r: { points: Readonly<Record<string, Point2>>; radii: Readonly<Record<string, number>> }): Geometry {
  return { points: r.points, radii: r.radii };
}

function expectNoCollapse(radii: Readonly<Record<string, number>>): void {
  for (const [id, r] of Object.entries(radii)) {
    expect(Number.isFinite(r), `radius of ${id}`).toBe(true);
    expect(r, `radius of ${id} collapsed or negative`).toBeGreaterThanOrEqual(MIN_RADIUS);
  }
}

/** Frame check: ok frames satisfy every constraint and keep every radius positive. Stalled frames hold a valid geometry too. */
function expectValidFrame(s: SketchInput, f: DragFrame, tol: number): void {
  expect(['ok', 'stalled']).toContain(f.status);
  expectNoCollapse(f.radii);
  expect(maxIndependent(s, geometryOf(f))).toBeLessThan(tol);
}

// ---- Item 1: a slot without a radius dimension must not collapse.
describe('item 1: slot with tangents and equal arcs, no radius dimension', () => {
  test('tangents, horizontal and equal, no dimensions: 4 degrees of freedom, equal redundant, arcs keep their radius', async () => {
    const mod = await modP;
    const s = slot({ radiusDim: false, equal: true, dims: false });
    const r = solveSketch(mod, s);
    expect(r.solved).toBe(true);
    expect(r.dof).toBe(4);
    expect(r.status).toBe('under');
    expect(r.redundant).toContain('eq');
    expect(r.conflicting).toEqual([]);
    expectNoCollapse(r.radii);
    expect(r.radii.R!).toBeGreaterThan(1);
    expect(maxIndependent(s, geometryOf(r))).toBeLessThan(1e-6);
  });

  test('the same slot without the equal constraint also keeps its radius', async () => {
    const mod = await modP;
    const s = slot({ radiusDim: false, equal: false, dims: false });
    const r = solveSketch(mod, s);
    expect(r.solved).toBe(true);
    expectNoCollapse(r.radii);
  });

  test('a slot with a radius dimension is fully constrained once the centre and width are fixed', async () => {
    const mod = await modP;
    const s = slot({ radiusDim: true, equal: true, dims: true });
    const r = solveSketch(mod, s);
    expect(r.solved).toBe(true);
    expect(r.status).toBe('fully');
    expect(r.redundant).toContain('eq');
    expect(r.radii.R!).toBeCloseTo(10, 6);
  });
});

// ---- Items 2 and 5: drags keep radii positive, arcs do not flip, and collapsing centres stall.
describe('items 2 and 5: drag validity', () => {
  test('dragging the slot end point of an arc: every frame keeps positive radii and satisfies the constraints', async () => {
    const mod = await modP;
    const s = slot({ radiusDim: false, equal: false, dims: false });
    const b = beginDrag(mod, s, { kind: 'point', point: 'P2' }, { x: 40.6 + 10 * Math.cos(88 * Math.PI / 180), y: 0.5 + 10 * Math.sin(88 * Math.PI / 180) });
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    const grab = { x: 40.6 + 10 * Math.cos(88 * Math.PI / 180), y: 0.5 + 10 * Math.sin(88 * Math.PI / 180) };
    for (let i = 1; i <= 30; i++) {
      const f = b.session.move({ x: grab.x + 0.9 * i * Math.cos(-1.2), y: grab.y - 0.9 * i * Math.sin(1.2) * 0.8 });
      expectValidFrame(s, f, 1e-5);
    }
    b.session.end();
  });

  test('dragging the two centres of a slot together never reports a collapsed shape as ok', async () => {
    const mod = await modP;
    const s = slot({ radiusDim: false, equal: false, dims: false });
    const b = beginDrag(mod, s, { kind: 'point', point: 'C2' }, { x: 40.6, y: 0.5 });
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    for (let i = 1; i <= 12; i++) {
      const f = b.session.move({ x: 40.6 - 3.5 * i, y: 0.5 });
      expectNoCollapse(f.radii);
      if (f.status === 'ok') expect(maxIndependent(s, geometryOf(f))).toBeLessThan(1e-5);
    }
    b.session.end();
  });

  test('a pointer position the constraints cannot reach keeps a valid geometry (soft pins follow as far as allowed)', async () => {
    const mod = await modP;
    const s = slot({ radiusDim: true, equal: false, dims: true });
    const grab = { x: 40.6 + 10 * Math.cos(88 * Math.PI / 180), y: 0.5 + 10 * Math.sin(88 * Math.PI / 180) };
    const b = beginDrag(mod, s, { kind: 'point', point: 'P2' }, grab);
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    const f = b.session.move({ x: 40.6, y: -500 });
    expect(['ok', 'stalled']).toContain(f.status);
    expectNoCollapse(f.radii);
    expect(maxIndependent(s, geometryOf(f))).toBeLessThan(1e-5);
    b.session.end();
  });
});

// ---- Item 4: arcs with slightly unequal end point distances are accepted; grossly inconsistent ones are refused.
describe('item 4: arc end point tolerance', () => {
  test('an arc whose end points differ by 0.02 percent from its centre is accepted', () => {
    const s = sketch([pt('C', 0, 0), pt('S', 10, 0), pt('E', 0, 9.9978), arc('A', 'C', 'S', 'E')], []);
    expect(isValid(validateSketch(s))).toBe(true);
  });

  test('an arc whose end points are 20 percent apart from its centre is refused', () => {
    const s = sketch([pt('C', 0, 0), pt('S', 5, 0), pt('E', 0, 6), arc('A', 'C', 'S', 'E')], []);
    expect(isValid(validateSketch(s))).toBe(false);
  });
});

// ---- Item 3: a conflict in a 300-entity chain names the conflict and does not take the worker down.
describe('item 3: conflict naming on a 300-entity chain', () => {
  test('two contradictory lengths are named, the host survives, and the result is within the time limit', async () => {
    const base = chain(300, true, 0);
    const s = sketch([...base.entities], [...base.constraints, con({ kind: 'distance', a: P('p0'), b: P('p1'), value: 25 }, 'bad')]);
    const host = new SolverHost(() => loadPlanegcs());
    const t0 = performance.now();
    const res = await host.handle({ id: 1, op: 'solve', payload: { sketch: s } });
    const ms = performance.now() - t0;
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const r = res.result as SolveResult;
    expect(r.status).toBe('over');
    expect(r.conflicting).toContain('bad');
    expect(r.conflicting).toContain('len0');
    expect(r.solved).toBe(false);
    expect(ms).toBeLessThan(5000);
    // The host still solves afterwards.
    const ok = await host.handle({ id: 2, op: 'solve', payload: { sketch: chain(20, true, 0) } });
    expect(ok.ok).toBe(true);
  }, 60_000);

  test('a conflict is reported as minimal when the search completes', async () => {
    const mod = await modP;
    const s = sketch([pt('A', 0, 0), pt('B', 10, 0), line('L', 'A', 'B')], [
      con({ kind: 'fixed', point: P('A') }, 'fA'),
      con({ kind: 'distance', a: P('A'), b: P('B'), value: 10 }, 'd10'),
      con({ kind: 'distance', a: P('A'), b: P('B'), value: 12 }, 'd12'),
    ]);
    const r = solveSketch(mod, s);
    expect(r.status).toBe('over');
    expect([...r.conflicting].sort()).toEqual(['d10', 'd12']);
  });
});

// ---- Item 8: timing regression limits. The budget is CPU time of this process, not wall time: wall time moves with
// the load on the machine (1000 to 1450 ms for the same warm solve on a busy machine), while the CPU time of a warm
// solve stays near 130 to 170 ms. The budget is about 2.7 times the typical warm figure, so noise passes and a solver
// five times slower (about 650 to 750 ms) fails it.
const CHAIN300_CPU_BUDGET_MS = 400;

/** CPU milliseconds (user and system) this process spends in `fn`. */
function cpuMsOf<T>(fn: () => T): { value: T; cpuMs: number } {
  const c0 = process.cpuUsage();
  const value = fn();
  const c = process.cpuUsage(c0);
  return { value, cpuMs: (c.user + c.system) / 1000 };
}

describe('item 8: timing limits', () => {
  test('a fully constrained 300-line chain solves and analyses within the CPU budget', async () => {
    const mod = await modP;
    const s = chain(300, true, 0.5);
    solveSketch(mod, s); // warm-up: the first solve in a process pays for compiling and cold caches
    const { value: r, cpuMs } = cpuMsOf(() => solveSketch(mod, s));
    expect(r.solved).toBe(true);
    expect(r.timings.analyzeMs).toBeLessThan(200);
    // OPS03_SLOWDOWN is an artificial slowdown factor, for showing that this check fails. It is 1 in normal runs.
    const slowdown = Number(process.env.OPS03_SLOWDOWN ?? 1);
    expect(cpuMs * slowdown, `CPU ${cpuMs.toFixed(0)} ms x ${slowdown}`).toBeLessThan(CHAIN300_CPU_BUDGET_MS);
  }, 60_000);

  test('the budget catches a fivefold slowdown of this solve', async () => {
    const mod = await modP;
    const s = chain(300, true, 0.5);
    solveSketch(mod, s); // warm-up, as in the test above
    const { cpuMs } = cpuMsOf(() => solveSketch(mod, s));
    expect(cpuMs * 5).toBeGreaterThan(CHAIN300_CPU_BUDGET_MS);
  }, 60_000);
});

// ---- Randomised: seeded profiles, small errors, dimension changes, point drags.
function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function perturb(s: SketchInput, rnd: () => number, amount: number): SketchInput {
  const entities = s.entities.map((e) => {
    if (e.kind !== 'point') return e;
    return { ...e, x: e.x + (rnd() * 2 - 1) * amount, y: e.y + (rnd() * 2 - 1) * amount };
  });
  return { entities, constraints: s.constraints };
}

function scaleDimension(s: SketchInput, id: string, factor: number): SketchInput {
  return {
    entities: s.entities,
    constraints: s.constraints.map((c) => {
      if (c.id !== id) return c;
      const k = c.constraint;
      return 'value' in k ? { ...c, constraint: { ...k, value: k.value * factor } } : c;
    }),
  };
}

describe('randomised: profiles with small errors, dimension changes and point drags', () => {
  test('after every step: no degenerate geometry, status matches the independent residuals', async () => {
    const mod = await modP;
    const rnd = prng(20260612);
    const profiles: { name: string; make: () => SketchInput; dim: string; points: string[] }[] = [
      { name: 'slot', make: () => slot({ radiusDim: true, equal: false, dims: true }), dim: 'rR', points: ['C1', 'C2', 'P1', 'P2', 'P3', 'P4'] },
      { name: 'rectangle', make: () => rectangle(40, 25, { fixCorner: true, dims: true }), dim: 'rW', points: ['P0', 'P1', 'P2', 'P3'] },
      { name: 'chain', make: () => chain(8, true, 0.3, 11), dim: 'len3', points: ['p1', 'p2', 'p3', 'p4'] },
    ];
    let steps = 0;
    for (const prof of profiles) {
      const base = prof.make();
      for (let i = 0; i < 25; i++) {
        steps++;
        const factor = Math.pow(10, rnd() * 2 - 1); // 0.1x to 10x
        const s0 = perturb(scaleDimension(base, prof.dim, factor), rnd, 0.05);
        const r = solveSketch(mod, s0);
        if (r.status === 'under' || r.status === 'fully') {
          expect(r.solved, `${prof.name} step ${i}`).toBe(true);
          expectNoCollapse(r.radii);
          expect(maxIndependent(s0, geometryOf(r)), `${prof.name} step ${i} residual`).toBeLessThan(1e-6);
        } else {
          expect(r.solved).toBe(false);
          expect(r.status === 'over' ? r.conflicting.length : 1).toBeGreaterThan(0);
        }
        // Point drag on a solved sketch.
        if (r.solved) {
          const id = prof.points[Math.floor(rnd() * prof.points.length)]!;
          const at = r.points[id];
          if (!at) continue;
          const b = beginDrag(mod, s0, { kind: 'point', point: id }, at);
          if (!b.ok) continue;
          for (let k = 1; k <= 4; k++) {
            const f = b.session.move({ x: at.x + (rnd() * 2 - 1) * 4, y: at.y + (rnd() * 2 - 1) * 4 });
            steps++;
            expectNoCollapse(f.radii);
            if (f.status === 'ok') expect(maxIndependent(s0, geometryOf(f)), `${prof.name} drag ${id}`).toBeLessThan(1e-5);
          }
          b.session.end();
        }
      }
    }
    expect(steps).toBeGreaterThan(75);
  }, 120_000);
});

// ---- Round 2. Conflicts need a proof (ADR-009); drags keep lengths above the limit; arcs above 1 percent are flagged.
function plantedSketch(rnd: () => number): SketchInput {
  const n = 3 + Math.floor(rnd() * 4);
  const truth: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    truth.push([Math.cos((i * 2 * Math.PI) / n) * (10 + rnd() * 20), Math.sin((i * 2 * Math.PI) / n) * (10 + rnd() * 20)]);
  }
  const ents: SketchEntity[] = [];
  for (let i = 0; i < n; i++) ents.push(pt(`p${i}`, (rnd() * 2 - 1) * 300, (rnd() * 2 - 1) * 300));
  ents[0] = pt('p0', truth[0]![0], truth[0]![1]);
  const cons = [con({ kind: 'fixed', point: P('p0') }, 'f0')];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (rnd() < 0.55 || j === i + 1 || i === 0) {
        const d = Math.hypot(truth[i]![0] - truth[j]![0], truth[i]![1] - truth[j]![1]);
        cons.push(con({ kind: 'distance', a: P(`p${i}`), b: P(`p${j}`), value: d }, `d${i}_${j}`));
      }
    }
  }
  return sketch(ents, cons);
}

describe('round 2: conflicts need a proof', () => {
  test('300 seeded planted-consistent sketches from far starts: zero false conflicts', async () => {
    const mod = await modP;
    const rnd = prng(99);
    let falseConflicts = 0;
    let solved = 0;
    for (let t = 0; t < 300; t++) {
      const r = solveSketch(mod, plantedSketch(rnd));
      if (r.status === 'over' || r.conflicting.length > 0) falseConflicts++;
      if (r.solved) solved++;
    }
    expect(falseConflicts).toBe(0);
    expect(solved).toBeGreaterThanOrEqual(285);
  }, 300_000);

  test('a real 300-line conflict is named in under 500 ms, after a warm-up solve', async () => {
    const host = new SolverHost(() => loadPlanegcs());
    await host.handle({ id: 0, op: 'solve', payload: { sketch: chain(20, true, 0) } });
    const base = chain(300, true, 0);
    const s = sketch([...base.entities], [...base.constraints, con({ kind: 'distance', a: P('p0'), b: P('p1'), value: 25 }, 'bad')]);
    const t0 = performance.now();
    const res = await host.handle({ id: 1, op: 'solve', payload: { sketch: s } });
    const ms = performance.now() - t0;
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const r = res.result as SolveResult;
    expect(r.status).toBe('over');
    expect(r.conflicting).toEqual(expect.arrayContaining(['bad', 'len0']));
    expect(ms).toBeLessThan(500);
  }, 60_000);

  test('a large consistent sketch that the solver cannot finish is never reported as a conflict', async () => {
    const host = new SolverHost(() => loadPlanegcs());
    const n = 300;
    const ents: SketchEntity[] = [];
    const cs: SketchConstraint[] = [con({ kind: 'fixed', point: P('p0') }, 'fix0')];
    for (let i = 0; i <= n; i++) ents.push(pt(`p${i}`, i * 10 + (i ? 0.1 : 0), (i % 2) * 0.1));
    for (let i = 0; i < n; i++) {
      ents.push(line(`l${i}`, `p${i}`, `p${i + 1}`));
      cs.push(con({ kind: 'distance', a: P(`p${i}`), b: P(`p${i + 1}`), value: 10 }, `len${i}`));
      cs.push(con({ kind: 'horizontal', line: `l${i}` }, `h${i}`));
    }
    cs.push(con({ kind: 'horizontalDistance', a: P('p0'), b: P(`p${n}`), value: 10 * n - 100 }, 'hd'));
    const res = await host.handle({ id: 1, op: 'solve', payload: { sketch: sketch(ents, cs) } });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const r = res.result as SolveResult;
    // The sketch is consistent (horizontal steps of 10 can run either way to reach 2900 in 300 steps), so no proof exists.
    // The solver may fail or run out of memory on it; either way the result must not claim a conflict.
    expect(r.status).toBe('failed');
    expect(r.conflicting).toEqual([]);
    expect(r.diagnostics.map((d) => d.code).some((c) => c === 'not-converged' || c === 'solver-error')).toBe(true);
    expect(r.diagnostics.map((d) => d.code)).not.toContain('conflict');
  }, 120_000);

  test('createSolver recovers from the planegcs abort and names the conflict without throwing', async () => {
    const solver = await createSolver();
    const base = chain(300, true, 0);
    const s = sketch([...base.entities], [...base.constraints, con({ kind: 'distance', a: P('p0'), b: P('p1'), value: 25 }, 'bad')]);
    const r = await solver.solve(s);
    expect(r.status).toBe('over');
    expect(r.conflicting).toContain('bad');
  }, 60_000);
});

describe('round 2: drag status and limits', () => {
  test('an end point dragged along its own circle is ok at every frame and reaches the pointer', async () => {
    const mod = await modP;
    const e60 = [10 * Math.cos(Math.PI / 3), 10 * Math.sin(Math.PI / 3)];
    const base = sketch(
      [pt('O', 0, 0), pt('S0', 10, 0), pt('E0', e60[0]!, e60[1]!), arc('a', 'O', 'S0', 'E0'), line('lnk', 'E0', 'S0')],
      [con({ kind: 'fixed', point: P('O') }, 'fO'), con({ kind: 'radius', entity: 'a', value: 10 }, 'rA')],
    );
    const b = beginDrag(mod, base, { kind: 'point', point: 'E0' }, { x: e60[0]!, y: e60[1]! });
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    for (let i = 1; i <= 10; i++) {
      const a = ((60 - i * 5) * Math.PI) / 180;
      const pointer = { x: 10 * Math.cos(a), y: 10 * Math.sin(a) };
      const f = b.session.move(pointer);
      expect(f.status).toBe('ok');
      expect(Math.hypot(f.points.E0!.x - pointer.x, f.points.E0!.y - pointer.y)).toBeLessThan(1e-5);
    }
    b.session.end();
  });

  test('a pointer past the reachable range: frames stop at the nearest valid position, stalled only without progress', async () => {
    const mod = await modP;
    const e60 = [10 * Math.cos(Math.PI / 3), 10 * Math.sin(Math.PI / 3)];
    const base = sketch(
      [pt('O', 0, 0), pt('S0', 10, 0), pt('E0', e60[0]!, e60[1]!), arc('a', 'O', 'S0', 'E0'), line('lnk', 'E0', 'S0')],
      [con({ kind: 'fixed', point: P('O') }, 'fO'), con({ kind: 'radius', entity: 'a', value: 10 }, 'rA')],
    );
    const b = beginDrag(mod, base, { kind: 'point', point: 'E0' }, { x: e60[0]!, y: e60[1]! });
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    let prev = { x: e60[0]!, y: e60[1]! };
    for (const pointer of [{ x: 0.5, y: 0.3 }, { x: -1, y: -1 }, { x: -4, y: -6 }, { x: -8, y: -6 }]) {
      const f = b.session.move(pointer);
      expectNoCollapse(f.radii);
      if (f.status === 'stalled') {
        expect(f.points.E0).toEqual(prev);
      } else {
        expect(f.status).toBe('ok');
      }
      prev = f.points.E0!;
    }
    b.session.end();
  });

  test('dragging slot centre C2 onto C1: lines, radii and centre distance stay above the drag limit', async () => {
    const mod = await modP;
    const s = slot({ radiusDim: false, equal: false, dims: false });
    const pos = (id: string) => {
      const e = s.entities.find((x) => x.id === id);
      return e && e.kind === 'point' ? { x: e.x, y: e.y } : { x: NaN, y: NaN };
    };
    const c1 = pos('C1');
    const c2 = pos('C2');
    const d0 = Math.hypot(c2.x - c1.x, c2.y - c1.y);
    const b = beginDrag(mod, s, { kind: 'point', point: 'C2' }, c2);
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    const limit = (size0: number) => Math.min(size0, Math.max(0.001, 0.001 * size0));
    for (let i = 1; i <= 12; i++) {
      const f = b.session.move({ x: c2.x - 3.5 * i, y: c2.y });
      const cd = Math.hypot(f.points.C2!.x - f.points.C1!.x, f.points.C2!.y - f.points.C1!.y);
      expect(cd).toBeGreaterThanOrEqual(limit(d0) - 1e-9);
      for (const e of s.entities) {
        if (e.kind !== 'line') continue;
        const a = f.points[e.start]!, z = f.points[e.end]!;
        const len0 = Math.hypot(pos(e.end).x - pos(e.start).x, pos(e.end).y - pos(e.start).y);
        expect(Math.hypot(z.x - a.x, z.y - a.y)).toBeGreaterThanOrEqual(limit(len0) - 1e-9);
      }
      expectNoCollapse(f.radii);
    }
    b.session.end();
  });
});

describe('round 2: arc end point diagnostics', () => {
  test('an arc 5 percent off is accepted with an arc-mismatch warning; 0.5 percent is accepted silently; 20 percent is refused', () => {
    const arcAt = (gap: number) => sketch([pt('C', 0, 0), pt('S', 10, 0), pt('E', 0, 10 * (1 + gap)), arc('A', 'C', 'S', 'E')], []);
    const five = validateSketch(arcAt(0.05));
    expect(isValid(five)).toBe(true);
    expect(five.map((d) => d.code)).toContain('arc-mismatch');
    const half = validateSketch(arcAt(0.005));
    expect(isValid(half)).toBe(true);
    expect(half.map((d) => d.code)).not.toContain('arc-mismatch');
    expect(isValid(validateSketch(arcAt(0.2)))).toBe(false);
  });
});

// ---- Round 3: named conflicts, including sets where the best end point collapses.
function namedConflict(entities: SketchEntity[], cs: SketchConstraint[]): Promise<SolveResult> {
  return modP.then((mod) => solveSketch(mod, sketch(entities, cs)));
}

describe('round 3: named conflicts, exact ids', () => {

  test('perpendicular and a 45 degree angle between the same lines', async () => {
    const r = await namedConflict(
      [pt('A', 0, 0), pt('B', 10, 0), line('L1', 'A', 'B'), pt('C', 0, 5), pt('D', 3, 9), line('L2', 'C', 'D')],
      [con({ kind: 'fixed', point: P('A') }, 'fA'), con({ kind: 'fixed', point: P('B') }, 'fB'), con({ kind: 'fixed', point: P('C') }, 'fC'),
        con({ kind: 'perpendicular', a: 'L1', b: 'L2' }, 'perp'), con({ kind: 'angle', a: 'L1', b: 'L2', value: Math.PI / 4 }, 'ang')],
    );
    expect(r.status).toBe('over');
    expect([...r.conflicting].sort()).toEqual(['ang', 'perp']);
  });

  test('parallel and perpendicular between two lines', async () => {
    const r = await namedConflict(
      [pt('A', 0, 0), pt('B', 10, 0), line('L1', 'A', 'B'), pt('C', 0, 5), pt('D', 3, 9), line('L2', 'C', 'D')],
      [con({ kind: 'parallel', a: 'L1', b: 'L2' }, 'par'), con({ kind: 'perpendicular', a: 'L1', b: 'L2' }, 'perp')],
    );
    expect(r.status).toBe('over');
    expect([...r.conflicting].sort()).toEqual(['par', 'perp']);
  });

  test('horizontal and vertical on one line', async () => {
    const r = await namedConflict(
      [pt('A', 0, 0), pt('B', 10, 0), line('L', 'A', 'B')],
      [con({ kind: 'horizontal', line: 'L' }, 'h'), con({ kind: 'vertical', line: 'L' }, 'v')],
    );
    expect(r.status).toBe('over');
    expect([...r.conflicting].sort()).toEqual(['h', 'v']);
  });

  test('two different angles between the same lines', async () => {
    const r = await namedConflict(
      [pt('A', 0, 0), pt('B', 10, 0), line('L1', 'A', 'B'), pt('C', 0, 5), pt('D', 3, 9), line('L2', 'C', 'D')],
      [con({ kind: 'fixed', point: P('A') }, 'fA'), con({ kind: 'fixed', point: P('B') }, 'fB'), con({ kind: 'fixed', point: P('C') }, 'fC'),
        con({ kind: 'angle', a: 'L1', b: 'L2', value: Math.PI / 6 }, 'a30'), con({ kind: 'angle', a: 'L1', b: 'L2', value: Math.PI / 3 }, 'a60')],
    );
    expect(r.status).toBe('over');
    expect([...r.conflicting].sort()).toEqual(['a30', 'a60']);
  });

  test('two different lengths on one line', async () => {
    const r = await namedConflict(
      [pt('A', 0, 0), pt('B', 10, 0)],
      [con({ kind: 'fixed', point: P('A') }, 'fA'), con({ kind: 'distance', a: P('A'), b: P('B'), value: 10 }, 'd10'), con({ kind: 'distance', a: P('A'), b: P('B'), value: 12 }, 'd12')],
    );
    expect(r.status).toBe('over');
    expect([...r.conflicting].sort()).toEqual(['d10', 'd12']);
  });

  test('two different radii on one circle', async () => {
    const r = await namedConflict(
      [pt('O', 0, 0), circle('K', 'O', 6)],
      [con({ kind: 'fixed', point: P('O') }, 'fO'), con({ kind: 'radius', entity: 'K', value: 5 }, 'r5'), con({ kind: 'radius', entity: 'K', value: 7 }, 'r7')],
    );
    expect(r.status).toBe('over');
    expect([...r.conflicting].sort()).toEqual(['r5', 'r7']);
  });

  test('a rectangle whose opposite sides have different lengths', async () => {
    const r = await namedConflict(
      [pt('P0', 0, 0), pt('P1', 40, 0), pt('P2', 40, 25), pt('P3', 0, 25), line('s01', 'P0', 'P1'), line('s12', 'P1', 'P2'), line('s23', 'P2', 'P3'), line('s30', 'P3', 'P0')],
      [con({ kind: 'fixed', point: P('P0') }, 'fix'), con({ kind: 'horizontal', line: 's01' }, 'h01'), con({ kind: 'vertical', line: 's12' }, 'v12'),
        con({ kind: 'horizontal', line: 's23' }, 'h23'), con({ kind: 'vertical', line: 's30' }, 'v30'),
        con({ kind: 'distance', a: P('P0'), b: P('P1'), value: 40 }, 'w40'), con({ kind: 'distance', a: P('P2'), b: P('P3'), value: 30 }, 'w30')],
    );
    expect(r.status).toBe('over');
    // Minimal set: the two lengths, the bottom side, the right side and the left side. The top horizontal is not needed:
    // with the left side vertical, a 40 mm bottom and a 30 mm top already cannot close, so it is left out.
    expect([...r.conflicting].sort()).toEqual(['h01', 'v12', 'v30', 'w30', 'w40']);
  });

  test('a triangle with sides 10, 10 and 30', async () => {
    const r = await namedConflict(
      [pt('A', 0, 0), pt('B', 10, 0), pt('C', 5, 5), line('AB', 'A', 'B'), line('BC', 'B', 'C'), line('CA', 'C', 'A')],
      [con({ kind: 'fixed', point: P('A') }, 'fix'), con({ kind: 'distance', a: P('A'), b: P('B'), value: 10 }, 'ab'),
        con({ kind: 'distance', a: P('B'), b: P('C'), value: 10 }, 'bc'), con({ kind: 'distance', a: P('C'), b: P('A'), value: 30 }, 'ca')],
    );
    expect(r.status).toBe('over');
    expect([...r.conflicting].sort()).toEqual(['ab', 'bc', 'ca']);
  });
});

/**
 * Planted-consistent sketch on a grid, so that horizontal, vertical, parallel, perpendicular, equal-length, angle,
 * radius and equal-radius constraints all hold exactly at the planted geometry. Starts are far from it.
 */
function gridPlanted(rnd: () => number): { sketch: SketchInput; truth: Geometry } {
  const n = 4 + Math.floor(rnd() * 4);
  const truth: [number, number][] = [];
  for (let i = 0; i < n; i++) truth.push([10 * Math.floor(rnd() * 4), 10 * Math.floor(rnd() * 4)]);
  const lineEnds: [number, number][] = [];
  const m = 3 + Math.floor(rnd() * 4);
  for (let k = 0; k < m; k++) {
    const i = Math.floor(rnd() * n);
    const j = Math.floor(rnd() * n);
    const d = Math.hypot(truth[i]![0] - truth[j]![0], truth[i]![1] - truth[j]![1]);
    if (i !== j && d > 0) lineEnds.push([i, j]);
  }
  const circles: { c: number; r: number }[] = [];
  const nc = Math.floor(rnd() * 3);
  for (let k = 0; k < nc; k++) circles.push({ c: Math.floor(rnd() * n), r: rnd() < 0.5 ? 5 : 10 });

  const ents: SketchEntity[] = [];
  for (let i = 0; i < n; i++) {
    if (i === 0) ents.push(pt('p0', truth[0]![0], truth[0]![1]));
    else ents.push(pt(`p${i}`, (rnd() * 2 - 1) * 300, (rnd() * 2 - 1) * 300));
  }
  lineEnds.forEach(([i, j], k) => ents.push(line(`l${k}`, `p${i}`, `p${j}`)));
  circles.forEach((c, k) => ents.push(circle(`c${k}`, `p${c.c}`, 1 + rnd() * 40)));

  const cs: SketchConstraint[] = [con({ kind: 'fixed', point: P('p0') }, 'f0')];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (rnd() < 0.4) {
        const d = Math.hypot(truth[i]![0] - truth[j]![0], truth[i]![1] - truth[j]![1]);
        if (d > 0) cs.push(con({ kind: 'distance', a: P(`p${i}`), b: P(`p${j}`), value: d }, `d${i}_${j}`));
      }
    }
  }
  const dir = (k: number) => {
    const [i, j] = lineEnds[k]!;
    return [truth[j]![0] - truth[i]![0], truth[j]![1] - truth[i]![1]] as const;
  };
  lineEnds.forEach((_, k) => {
    const [dx, dy] = dir(k);
    if (dy === 0 && rnd() < 0.8) cs.push(con({ kind: 'horizontal', line: `l${k}` }, `h${k}`));
    if (dx === 0 && rnd() < 0.8) cs.push(con({ kind: 'vertical', line: `l${k}` }, `v${k}`));
  });
  for (let a = 0; a < lineEnds.length; a++) {
    for (let b = a + 1; b < lineEnds.length; b++) {
      const [ax, ay] = dir(a);
      const [bx, by] = dir(b);
      const cross = ax * by - ay * bx;
      const dot = ax * bx + ay * by;
      const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
      if (Math.abs(cross) < 1e-9 && rnd() < 0.7) cs.push(con({ kind: 'parallel', a: `l${a}`, b: `l${b}` }, `par${a}_${b}`));
      if (Math.abs(dot) < 1e-9 && rnd() < 0.7) cs.push(con({ kind: 'perpendicular', a: `l${a}`, b: `l${b}` }, `perp${a}_${b}`));
      if (Math.abs(cross) >= 1e-9 && Math.abs(dot) >= 1e-9 && rnd() < 0.3) {
        cs.push(con({ kind: 'angle', a: `l${a}`, b: `l${b}`, value: Math.atan2(cross, dot) }, `ang${a}_${b}`));
      }
      if (Math.abs(la - lb) < 1e-9 && rnd() < 0.7) cs.push(con({ kind: 'equal', a: `l${a}`, b: `l${b}` }, `eql${a}_${b}`));
    }
  }
  circles.forEach((c, k) => {
    if (rnd() < 0.6) cs.push(con({ kind: 'radius', entity: `c${k}`, value: c.r }, `rad${k}`));
  });
  for (let a = 0; a < circles.length; a++) {
    for (let b = a + 1; b < circles.length; b++) {
      if (circles[a]!.r === circles[b]!.r && rnd() < 0.7) cs.push(con({ kind: 'equal', a: `c${a}`, b: `c${b}` }, `eqr${a}_${b}`));
    }
  }
  const truthPoints: Record<string, Point2> = {};
  truth.forEach((q, i) => (truthPoints[`p${i}`] = { x: q[0], y: q[1] }));
  const truthRadii: Record<string, number> = {};
  circles.forEach((c, k) => (truthRadii[`c${k}`] = c.r));
  return { sketch: sketch(ents, cs), truth: { points: truthPoints, radii: truthRadii } };
}

test('round 3: 300 seeded grid-planted sketches with angle, parallel, perpendicular, H/V, equal and radius: zero false conflicts', async () => {
  const mod = await modP;
  const rnd = prng(20260615);
  let falseConflicts = 0;
  let solved = 0;
  let badPlanted = 0;
  const examples: string[] = [];
  for (let t = 0; t < 300; t++) {
    const { sketch: s, truth } = gridPlanted(rnd);
    // The generator's own geometry must satisfy every constraint, or the case proves nothing.
    if (maxIndependent(s, truth) > 1e-9) badPlanted++;
    const r = solveSketch(mod, s);
    if (r.status === 'over' || r.conflicting.length > 0) {
      falseConflicts++;
      if (examples.length < 3) examples.push(`case ${t}: ${JSON.stringify(r.conflicting)}`);
    }
    if (r.solved) solved++;
  }
  expect(badPlanted).toBe(0);
  expect(examples).toEqual([]);
  expect(falseConflicts).toBe(0);
  expect(solved).toBeGreaterThanOrEqual(200);
}, 300_000);
