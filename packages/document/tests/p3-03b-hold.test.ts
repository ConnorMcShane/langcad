// P3-03b item 3: when a point-to-line size changes, the circle moves and the plate it is measured from stays. The plate's
// four edges keep their positions and lengths. Only when the circle cannot move does the plate move, and then as a whole.
// For two parallel edges the edge picked second moves; the first edge's ends stay. The fake solver is least squares, so
// answers agree with the exact values to about 1e-9.

import { describe, expect, it } from 'vitest';
import { addFeature } from '../src/edit/commands';
import { Regenerator, type RegenResult } from '../src/regen';
import { emptyDocument } from '../src/samples/block-part';
import { FakeKernel } from '../src/testing/fake-kernel';
import { FakeSolver } from '../src/testing/fake-solver';
import type { ModelDocument, SketchConstraint, SketchEntity } from '../src/schema/types';
import type { SolveRequest } from '../src/contracts/solver';

const P = (entity: string, point: 'self' | 'start' | 'end' | 'center' = 'self') => ({ entity, point });

/** A plate drawn at 60 x 40 with its corners at (0,0), (60,0), (60,40), (0,40). `pinned` fixes the corner ep1 too. */
function plate(pinned: boolean): { entities: SketchEntity[]; constraints: SketchConstraint[] } {
  const entities: SketchEntity[] = [
    { id: 'ep1', kind: 'point', x: 0, y: 0 },
    { id: 'ep2', kind: 'point', x: 60, y: 0 },
    { id: 'ep3', kind: 'point', x: 60, y: 40 },
    { id: 'ep4', kind: 'point', x: 0, y: 40 },
    { id: 'e1', kind: 'line', start: 'ep1', end: 'ep2' },
    { id: 'e2', kind: 'line', start: 'ep2', end: 'ep3' },
    { id: 'e3', kind: 'line', start: 'ep3', end: 'ep4' },
    { id: 'e4', kind: 'line', start: 'ep4', end: 'ep1' },
  ];
  const constraints: SketchConstraint[] = [
    { id: 'k_h1', enabled: true, constraint: { kind: 'horizontal', line: 'e1' } },
    { id: 'k_v2', enabled: true, constraint: { kind: 'vertical', line: 'e2' } },
    { id: 'k_h3', enabled: true, constraint: { kind: 'horizontal', line: 'e3' } },
    { id: 'k_v4', enabled: true, constraint: { kind: 'vertical', line: 'e4' } },
  ];
  if (pinned) {
    constraints.push({ id: 'k_fix', enabled: true, constraint: { kind: 'fixed', point: P('ep1') } });
    constraints.push({ id: 'k_w', enabled: true, constraint: { kind: 'horizontalDistance', a: P('ep1'), b: P('ep2'), value: { expr: '60 mm' } } });
    constraints.push({ id: 'k_hh', enabled: true, constraint: { kind: 'verticalDistance', a: P('ep2'), b: P('ep3'), value: { expr: '40 mm' } } });
  }
  return { entities, constraints };
}

/** A circle of radius 5 at (x, 20) inside the plate, with its centre `hc`. */
const circle = (x: number): SketchEntity[] => [
  { id: 'hc', kind: 'point', x, y: 20 },
  { id: 'hole', kind: 'circle', center: 'hc', radius: 5 },
];

const sizeLeft = (expr: string): SketchConstraint => ({
  id: 'k_left',
  enabled: true,
  constraint: { kind: 'distanceToLine', a: P('hc'), line: 'e4', value: { expr } },
});

function build(entities: SketchEntity[], constraints: SketchConstraint[]): ModelDocument {
  return addFeature(emptyDocument('doc-p3-03b-hold', 'P3-03b hold'), {
    id: 's1',
    name: 'Sketch 1',
    kind: 'sketch',
    suppressed: false,
    plane: { kind: 'origin', plane: 'XY' },
    entities,
    constraints,
  });
}

function fresh() {
  const kernel = new FakeKernel();
  return { regen: new Regenerator({ kernel, solver: new FakeSolver() }), gen: { n: 0 } };
}

/** Regenerates and returns the solved points of the sketch, with the run's status. */
async function solve(ctx: ReturnType<typeof fresh>, doc: ModelDocument) {
  const run = (await ctx.regen.regenerate(doc, { generation: ++ctx.gen.n })).current as RegenResult;
  const sk = run.sketches.get('s1');
  if (!sk) throw new Error(`no sketch: ${run.status}`);
  return { status: sk.status, points: sk.points as Record<string, { x: number; y: number }> };
}

/** The fake solver is least squares and converges to about 2e-6 on these sketches; the real solver is tested in packages/solver. */
const TOL = 1e-5;
function expectAt(p: { x: number; y: number } | undefined, x: number, y: number): void {
  expect(p).toBeDefined();
  expect(Math.abs(p!.x - x)).toBeLessThan(TOL);
  expect(Math.abs(p!.y - y)).toBeLessThan(TOL);
}

const PLATE_CORNERS: [string, number, number][] = [
  ['ep1', 0, 0],
  ['ep2', 60, 0],
  ['ep3', 60, 40],
  ['ep4', 0, 40],
];

describe('P3-03b item 3: a changed point-to-line size moves the circle, not the plate', () => {
  it('the exact case: a free 60 x 40 plate, a circle 15 mm from its left edge; placed at 15, then set to 12: only the circle moves', async () => {
    const ctx = fresh();
    const p = plate(false);
    // The size is placed for the first time: the circle is free, the plate is free.
    const placed = await solve(ctx, build([...p.entities, ...circle(15)], [...p.constraints, sizeLeft('15 mm')]));
    expect(placed.status).toBe('solved');
    for (const [id, x, y] of PLATE_CORNERS) expectAt(placed.points[id], x, y);
    expectAt(placed.points.hc, 15, 20);
    // Then the size changes to 12: four edges keep their positions and lengths.
    const changed = await solve(ctx, build([...p.entities, ...circle(15)], [...p.constraints, sizeLeft('12 mm')]));
    expect(changed.status).toBe('solved');
    for (const [id, x, y] of PLATE_CORNERS) expectAt(changed.points[id], x, y);
    expectAt(changed.points.hc, 12, 20);
  });

  it('a plate fixed in place: the circle moves and the plate does not', async () => {
    const ctx = fresh();
    const p = plate(true);
    await solve(ctx, build([...p.entities, ...circle(15)], [...p.constraints, sizeLeft('15 mm')]));
    const changed = await solve(ctx, build([...p.entities, ...circle(15)], [...p.constraints, sizeLeft('12 mm')]));
    for (const [id, x, y] of PLATE_CORNERS) expectAt(changed.points[id], x, y);
    expectAt(changed.points.hc, 12, 20);
  });

  it('a circle fixed in place: the size is still met, and the plate moves as a whole, keeping its 60 x 40 shape', async () => {
    const ctx = fresh();
    const p = plate(false);
    const fixedCentre: SketchConstraint = { id: 'k_hc', enabled: true, constraint: { kind: 'fixed', point: P('hc') } };
    await solve(ctx, build([...p.entities, ...circle(15)], [...p.constraints, fixedCentre, sizeLeft('15 mm')]));
    const changed = await solve(ctx, build([...p.entities, ...circle(15)], [...p.constraints, fixedCentre, sizeLeft('12 mm')]));
    expectAt(changed.points.hc, 15, 20);
    // The left edge is 12 mm from the circle's centre: the plate is shifted by +3 mm in x, and keeps its size.
    const dx = changed.points.ep1!.x;
    expect(Math.abs(dx - 3)).toBeLessThan(TOL);
    expectAt(changed.points.ep2, 60 + dx, 0);
    expectAt(changed.points.ep3, 60 + dx, 40);
    expectAt(changed.points.ep4, dx, 40);
  });

  it('a chain: a second circle held 15 mm from the first moves with it, and the plate stays', async () => {
    const ctx = fresh();
    const p = plate(false);
    const second: SketchEntity[] = [
      { id: 'hc2', kind: 'point', x: 30, y: 20 },
      { id: 'hole2', kind: 'circle', center: 'hc2', radius: 5 },
    ];
    const chain: SketchConstraint = {
      id: 'k_chain',
      enabled: true,
      constraint: { kind: 'distance', a: P('hc'), b: P('hc2'), value: { expr: '15 mm' } },
    };
    const build2 = (left: string) => build([...p.entities, ...circle(15), ...second], [...p.constraints, chain, sizeLeft(left)]);
    await solve(ctx, build2('15 mm'));
    const changed = await solve(ctx, build2('12 mm'));
    for (const [id, x, y] of PLATE_CORNERS) expectAt(changed.points[id], x, y);
    expectAt(changed.points.hc, 12, 20);
    const gap = Math.hypot(changed.points.hc2!.x - 12, changed.points.hc2!.y - 20);
    expect(Math.abs(gap - 15)).toBeLessThan(TOL);
  });

  it('two parallel edges: the edge picked second moves; the first edge keeps its ends, and the width stays', async () => {
    const ctx = fresh();
    const p = plate(false);
    // a is the bottom edge (picked first), b the top edge (picked second).
    const between = (expr: string): SketchConstraint => ({
      id: 'k_gap',
      enabled: true,
      constraint: { kind: 'distanceBetweenLines', a: 'e1', b: 'e3', value: { expr } },
    });
    await solve(ctx, build(p.entities, [...p.constraints, between('40 mm')]));
    const changed = await solve(ctx, build(p.entities, [...p.constraints, between('30 mm')]));
    expectAt(changed.points.ep1, 0, 0);
    expectAt(changed.points.ep2, 60, 0);
    expect(Math.abs(changed.points.ep3!.y - 30)).toBeLessThan(TOL);
    expect(Math.abs(changed.points.ep4!.y - 30)).toBeLessThan(TOL);
    expect(Math.abs(changed.points.ep3!.x - 60)).toBeLessThan(TOL);
  });
});

/** A fake solver that records each request, and can make a plan (a request with a hold or rigid helper) come back conflicting. */
function recordingSolver(failPlans = false) {
  const solver = new FakeSolver();
  const requests: SolveRequest[] = [];
  const orig = solver.solve.bind(solver);
  solver.solve = async (req: SolveRequest) => {
    requests.push(req);
    const r = await orig(req);
    const isPlan = req.constraints.some((c) => c.id.startsWith('hold:') || c.id.startsWith('rigid:'));
    return failPlans && isPlan ? { ...r, status: 'conflicting', conflicting: ['k_fail'] } : r;
  };
  const planCount = () => requests.filter((r) => r.constraints.some((c) => c.id.startsWith('hold:') || c.id.startsWith('rigid:'))).length;
  return { solver, requests, planCount };
}

describe('P3-03b item 3: the plan runs only for a changed size, and at most once', () => {
  it('a point moved with no size changed runs no plan (dragging the circle does not go through the holds)', async () => {
    const p = plate(false);
    const ents = [...p.entities, ...circle(15)];
    const rec = recordingSolver();
    const regen = new Regenerator({ kernel: new FakeKernel(), solver: rec.solver });
    await regen.regenerate(build(ents, [...p.constraints, sizeLeft('15 mm')]), { generation: 1 });
    const moved = ents.map((e) => (e.id === 'hc' ? { ...e, x: 14, y: 17 } : e)) as SketchEntity[];
    const before = rec.planCount();
    await regen.regenerate(build(moved, [...p.constraints, sizeLeft('15 mm')]), { generation: 2 });
    expect(rec.planCount() - before).toBe(0);
  });

  it('ten sizes changed together: one plan at most, so at most two solves, and a plan that fails falls back to the plain answer', async () => {
    const entities: SketchEntity[] = [...plate(false).entities];
    const constraints: SketchConstraint[] = [...plate(false).constraints];
    const sizes = (expr: string): SketchConstraint[] =>
      Array.from({ length: 10 }, (_, i) => ({
        id: `k_s${i}`,
        enabled: true,
        constraint: { kind: 'distanceToLine', a: P(`c${i}`), line: 'e4', value: { expr } },
      }));
    for (let i = 0; i < 10; i++) {
      entities.push({ id: `c${i}`, kind: 'point', x: 15, y: 4 * i + 2 });
      entities.push({ id: `h${i}`, kind: 'circle', center: `c${i}`, radius: 1 });
    }
    const rec = recordingSolver(true);
    const regen = new Regenerator({ kernel: new FakeKernel(), solver: rec.solver });
    await regen.regenerate(build(entities, [...constraints, ...sizes('15 mm')]), { generation: 1 });
    const before = rec.requests.length;
    const run = (await regen.regenerate(build(entities, [...constraints, ...sizes('12 mm')]), { generation: 2 })).current as RegenResult;
    const solvesForChange = rec.requests.length - before;
    expect(solvesForChange).toBeLessThanOrEqual(2);
    expect(rec.planCount()).toBeGreaterThan(0);
    // The failing plan is not used: the answer is the plain solve, where the free plate may slide. Each circle is still
    // 12 mm from the plate's left edge, which is the corner ep1.
    const sk = run.sketches.get('s1')!;
    for (let i = 0; i < 10; i++) expect(Math.abs(sk.points[`c${i}`]!.x - sk.points.ep1!.x - 12)).toBeLessThan(TOL);
  });
});

describe('P3-03b item 3: the change is seen during a preview, as in an open sketch', () => {
  it('a new sketch, previewed as a dry run, then a size placed in a second dry run: the plate stays (the app preview path)', async () => {
    const p = plate(false);
    const ents = [...p.entities, ...circle(15)];
    const rec = recordingSolver();
    const regen = new Regenerator({ kernel: new FakeKernel(), solver: rec.solver });
    // The rectangle alone is previewed first: no commit, so the committed state has no sketch at all.
    await regen.regenerate(build(ents, [...p.constraints]), { generation: 1, dryRun: true });
    const placed = (await regen.regenerate(build(ents, [...p.constraints, sizeLeft('15 mm')]), { generation: 2, dryRun: true })).current as RegenResult;
    expect(rec.planCount()).toBeGreaterThan(0);
    const sk = placed.sketches.get('s1')!;
    for (const [id, x, y] of PLATE_CORNERS) expectAt(sk.points[id], x, y);
    expectAt(sk.points.hc, 15, 20);
  });
});
