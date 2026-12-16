// P3-03b item 3 with the real planegcs solver, in Node: a changed point-to-line or between-lines size moves the point or the
// edge it is measured to, and the plate's corners stay where they were. These tests use the production SketchSolverAdapter
// over the in-process solver endpoint; the document-level tests use the fake solver.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { addFeature, emptyDocument, Regenerator, type ModelDocument, type Parameter, type RegenResult, type SketchFeature } from '@cad/document';
import { FakeKernel } from '@cad/document/testing';
import { createInProcessSolverEndpoint, createSolverClient } from '@cad/solver';
import { SketchSolverAdapter } from './sketch-solver-adapter';

type Ent = SketchFeature['entities'][number];
type Con = SketchFeature['constraints'][number];

const adapter = new SketchSolverAdapter(createSolverClient(createInProcessSolverEndpoint, {}));
afterAll(() => adapter.dispose?.());

/** A 4-point, 4-line rectangle with horizontal and vertical constraints, as the rectangle tool draws one. */
function rect(p: string, x0: number, y0: number, x1: number, y1: number): { ents: Ent[]; cons: Con[] } {
  const pts = [
    [`${p}a`, x0, y0],
    [`${p}b`, x1, y0],
    [`${p}c`, x1, y1],
    [`${p}d`, x0, y1],
  ] as const;
  const ents: Ent[] = pts.map(([id, x, y]) => ({ id, kind: 'point', x, y }));
  const L = (id: string, s: string, e: string): Ent => ({ id, kind: 'line', start: s, end: e });
  ents.push(L(`${p}bottom`, `${p}a`, `${p}b`), L(`${p}right`, `${p}b`, `${p}c`), L(`${p}top`, `${p}c`, `${p}d`), L(`${p}left`, `${p}d`, `${p}a`));
  const cons: Con[] = [
    { id: `${p}kh1`, enabled: true, constraint: { kind: 'horizontal', line: `${p}bottom` } },
    { id: `${p}kv2`, enabled: true, constraint: { kind: 'vertical', line: `${p}right` } },
    { id: `${p}kh3`, enabled: true, constraint: { kind: 'horizontal', line: `${p}top` } },
    { id: `${p}kv4`, enabled: true, constraint: { kind: 'vertical', line: `${p}left` } },
  ];
  return { ents, cons };
}

/** A circle of radius r whose centre is the point `c` at (x, y). */
function circle(c: string, x: number, y: number, r = 5): Ent[] {
  return [
    { id: c, kind: 'point', x, y },
    { id: `${c}circ`, kind: 'circle', center: c, radius: r },
  ];
}

const sizeToLine = (id: string, point: string, line: string, expr: string): Con => ({
  id,
  enabled: true,
  constraint: { kind: 'distanceToLine', a: { entity: point, point: 'self' }, line, value: { expr } },
});

function doc(entities: Ent[], constraints: Con[], parameters: Parameter[] = []): ModelDocument {
  const base = emptyDocument('doc-p3-03b-real', 'P3-03b real solver');
  const withParams = { ...base, parameters };
  return addFeature(withParams, {
    id: 's1',
    name: 'Sketch 1',
    kind: 'sketch',
    suppressed: false,
    plane: { kind: 'origin', plane: 'XY' },
    entities,
    constraints,
  });
}

// One regenerator per test, as the app has one: a size changed later is compared with the sketch's previous solve.
let regen: Regenerator;
let generation = 0;
beforeEach(() => {
  regen = new Regenerator({ kernel: new FakeKernel(), solver: adapter });
});
async function solve(d: ModelDocument) {
  const run = (await regen.regenerate(d, { generation: ++generation })).current as RegenResult;
  const sk = run.sketches.get('s1');
  if (!sk) throw new Error(`no sketch: ${run.status}`);
  return { status: sk.status, redundant: sk.redundant, points: sk.points as Record<string, { x: number; y: number }> };
}

const TOL = 0.01;
function near(p: { x: number; y: number } | undefined, x: number, y: number, what = ''): void {
  expect(p, what).toBeDefined();
  expect(Math.abs(p!.x - x), `${what} x`).toBeLessThan(TOL);
  expect(Math.abs(p!.y - y), `${what} y`).toBeLessThan(TOL);
}
/** Where the four corners of rectangle p were, read from a solve. */
function corners(points: Record<string, { x: number; y: number }>, p: string) {
  return ['a', 'b', 'c', 'd'].map((k) => points[`${p}${k}`]!);
}
function expectSame(before: { x: number; y: number }[], after: Record<string, { x: number; y: number }>, p: string): void {
  ['a', 'b', 'c', 'd'].forEach((k, i) => near(after[`${p}${k}`], before[i]!.x, before[i]!.y, `${p}${k}`));
}

describe('P3-03b item 3, real solver: a changed size moves the circle, and the plate stays', () => {
  it('the coordinator case: a 60 x 48 free plate, a circle 15 mm from its left edge, placed at 15 then set to 12', async () => {
    const r = rect('p', -30, -24, 30, 24);
    const ents = [...r.ents, ...circle('hc', -15, 0)];
    const drawn = corners(
      (await solve(doc(ents, r.cons))).points,
      'p',
    );
    const placed = await solve(doc(ents, [...r.cons, sizeToLine('k_left', 'hc', 'pleft', '15 mm')]));
    expect(placed.status).toBe('solved');
    expectSame(drawn, placed.points, 'p');
    near(placed.points.hc, -15, 0, 'centre at placement');
    const changed = await solve(doc(ents, [...r.cons, sizeToLine('k_left', 'hc', 'pleft', '12 mm')]));
    expect(changed.status).toBe('solved');
    expectSame(drawn, changed.points, 'p');
    near(changed.points.hc, -18, 0, 'centre after 12 mm');
    // The circle is 12 mm from the left edge: the left edge is at x = -30 and the centre at -18.
    expect(Math.abs(changed.points.hc!.x - (-30)) - 12).toBeLessThan(TOL);
  });

  it('the gap between the left and right edges set to 70: the right edge moves, the left edge and the circle keep their distance', async () => {
    const r = rect('p', -30, -24, 30, 24);
    const ents = [...r.ents, ...circle('hc', -15, 0)];
    const drawn = corners((await solve(doc(ents, r.cons))).points, 'p');
    const withCircle = [...r.cons, sizeToLine('k_left', 'hc', 'pleft', '12 mm')];
    await solve(doc(ents, withCircle));
    const gap: Con = { id: 'k_gap', enabled: true, constraint: { kind: 'distanceBetweenLines', a: 'pleft', b: 'pright', value: { expr: '70 mm' } } };
    const out = await solve(doc(ents, [...withCircle, gap]));
    expect(out.status, `redundant=${JSON.stringify(out.redundant)}`).toBe('solved');
    // The left edge is held: its ends are where they were drawn. The right edge is the one picked second, so it moves.
    near(out.points.pa, drawn[0]!.x, drawn[0]!.y, 'pa');
    near(out.points.pd, drawn[3]!.x, drawn[3]!.y, 'pd');
    near(out.points.pb, drawn[0]!.x + 70, drawn[1]!.y, 'pb');
    near(out.points.pc, drawn[0]!.x + 70, drawn[2]!.y, 'pc');
    // The centre is free along y (only its distance to the edge is sized): x is the requirement.
    expect(Math.abs(out.points.hc!.x - -18), 'circle keeps 12 mm from the left edge').toBeLessThan(TOL);
  });

  it('a horizontal pair: the gap between the bottom and top edges set to 40 mm reports no redundancy', async () => {
    const r = rect('p', -30, -24, 30, 24);
    const gap: Con = { id: 'k_gap', enabled: true, constraint: { kind: 'distanceBetweenLines', a: 'pbottom', b: 'ptop', value: { expr: '40 mm' } } };
    const out = await solve(doc(r.ents, [...r.cons, gap]));
    expect(out.status).toBe('solved');
    expect(out.redundant).toEqual([]);
  });

  it('a vertical pair: the gap between the left and right edges set to 70 mm reports no redundancy', async () => {
    const r = rect('p', -30, -24, 30, 24);
    const gap: Con = { id: 'k_gap', enabled: true, constraint: { kind: 'distanceBetweenLines', a: 'pleft', b: 'pright', value: { expr: '70 mm' } } };
    const out = await solve(doc(r.ents, [...r.cons, gap]));
    expect(out.status).toBe('solved');
    expect(out.redundant).toEqual([]);
  });

  it('a fixed plate: the circle moves, and the plate stays', async () => {
    const r = rect('p', -30, -24, 30, 24);
    const fix: Con = { id: 'k_fix', enabled: true, constraint: { kind: 'fixed', point: { entity: 'pa', point: 'self' } } };
    const ents = [...r.ents, ...circle('hc', -15, 0)];
    const base = [...r.cons, fix];
    const drawn = corners((await solve(doc(ents, base))).points, 'p');
    await solve(doc(ents, [...base, sizeToLine('k_left', 'hc', 'pleft', '15 mm')]));
    const out = await solve(doc(ents, [...base, sizeToLine('k_left', 'hc', 'pleft', '12 mm')]));
    expectSame(drawn, out.points, 'p');
    near(out.points.hc, -18, 0, 'circle at 12 mm');
  });

  it('a fixed circle: the size is met and the plate moves as one rigid body, keeping its 60 x 48 size', async () => {
    const r = rect('p', -30, -24, 30, 24);
    const fix: Con = { id: 'k_hc', enabled: true, constraint: { kind: 'fixed', point: { entity: 'hc', point: 'self' } } };
    const ents = [...r.ents, ...circle('hc', -15, 0)];
    const base = [...r.cons, fix];
    await solve(doc(ents, [...base, sizeToLine('k_left', 'hc', 'pleft', '15 mm')]));
    const out = await solve(doc(ents, [...base, sizeToLine('k_left', 'hc', 'pleft', '12 mm')]));
    near(out.points.hc, -15, 0, 'circle stays fixed');
    // The centre at x = -15 is 12 mm from the left edge, which therefore sits at x = -27: the plate moved +3 mm in x.
    near(out.points.pa, -27, -24, 'pa');
    near(out.points.pb, 33, -24, 'pb');
    near(out.points.pc, 33, 24, 'pc');
    near(out.points.pd, -27, 24, 'pd');
  });

  it('a chain: a second circle held 15 mm from the first moves with it, and the plate stays', async () => {
    const r = rect('p', -30, -24, 30, 24);
    const ents = [...r.ents, ...circle('hc', -15, 0), ...circle('hc2', 0, 0)];
    const chain: Con = { id: 'k_chain', enabled: true, constraint: { kind: 'distance', a: { entity: 'hc', point: 'self' }, b: { entity: 'hc2', point: 'self' }, value: { expr: '15 mm' } } };
    const drawn = corners((await solve(doc(ents, [...r.cons, chain]))).points, 'p');
    await solve(doc(ents, [...r.cons, chain, sizeToLine('k_left', 'hc', 'pleft', '15 mm')]));
    const out = await solve(doc(ents, [...r.cons, chain, sizeToLine('k_left', 'hc', 'pleft', '12 mm')]));
    expectSame(drawn, out.points, 'p');
    near(out.points.hc, -18, 0, 'first circle');
    expect(Math.hypot(out.points.hc2!.x - out.points.hc!.x, out.points.hc2!.y - out.points.hc!.y)).toBeCloseTo(15, 2);
  });

  it('ten sizes driven by one parameter: all circles move with it, and the plate stays', async () => {
    const r = rect('p', -50, -30, 50, 30);
    const ents: Ent[] = [...r.ents];
    const cons: Con[] = [...r.cons];
    const sizes: Con[] = [];
    for (let i = 0; i < 10; i++) {
      const y = -24 + i * 5;
      ents.push(...circle(`hc${i}`, -40, y, 1.5));
      sizes.push(sizeToLine(`k_s${i}`, `hc${i}`, 'pleft', 'gap'));
    }
    const param = (expr: string): Parameter[] => [{ id: 'gap', name: 'gap', kind: 'length', expr, scope: { kind: 'global' } } as Parameter];
    const drawn = corners((await solve(doc(ents, cons, param('12 mm')))).points, 'p');
    await solve(doc(ents, [...cons, ...sizes], param('12 mm')));
    const out = await solve(doc(ents, [...cons, ...sizes], param('20 mm')));
    expect(out.status).toBe('solved');
    expectSame(drawn, out.points, 'p');
    // Each centre is free along y (only its distance to the left edge is sized), so only x is required.
    for (let i = 0; i < 10; i++) {
      // The left edge is at x = -50 and the size is now 20 mm.
      expect(Math.abs(out.points[`hc${i}`]!.x - (-50 + 20)), `circle ${i} x`).toBeLessThan(TOL);
    }
  });
});
