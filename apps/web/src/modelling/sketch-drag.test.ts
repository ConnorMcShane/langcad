// Dragging a sketch on the real solver through the document host (P3-11). A drag moves a point, a line or a circle's radius
// with the pointer. Where the pointer can be reached within the sketch's relations and sizes, the dragged thing ends there;
// where it cannot, it ends at the nearest place that can, or the release is refused with one line of text. Every expected
// value below is worked out by hand in its comment. Each drag is one undo step.
import { afterEach, describe, expect, it } from 'vitest';
import { emptyDocument } from '@cad/document';
import { createInProcessClient, type InProcessClient } from '@cad/kernel/testing';
import { createInProcessSolverEndpoint, createSolverClient } from '@cad/solver';
import { createBodyCatalog } from '../viewport/body-catalog';
import { frameFromReferencePlane } from '../sketch/plane/frame';
import type { SketchBatch, SketchConstraint, SketchEntity } from '../sketch/model/types';
import { KernelGeometry } from './kernel-adapter';
import { createModellingController, type ModellingController } from './modelling-controller';
import { DocumentSketchHost, type SketchTarget } from './document-sketch-host';
import { SketchSolverAdapter } from './sketch-solver-adapter';

const live: InProcessClient[] = [];
const controllers: ModellingController[] = [];

afterEach(async () => {
  for (const c of controllers.splice(0)) await c.dispose();
  for (const l of live.splice(0)) await l.client.dispose();
});

function setup(): ModellingController {
  const kernel = createInProcessClient({});
  live.push(kernel);
  const ctl = createModellingController({
    kernel: new KernelGeometry(kernel.client),
    solver: new SketchSolverAdapter(createSolverClient(createInProcessSolverEndpoint, {})),
    catalog: createBodyCatalog(),
    document: emptyDocument(),
  });
  controllers.push(ctl);
  return ctl;
}

function target(): SketchTarget {
  return { sketchId: 's1', isNew: true, name: 'Sketch 1', plane: { kind: 'origin', plane: 'XY' }, frame: frameFromReferencePlane('plane-xy'), entities: [], constraints: [] };
}

const P = (id: string, x: number, y: number): SketchEntity => ({ id, kind: 'point', x, y });
const L = (id: string, start: string, end: string): SketchEntity => ({ id, kind: 'line', start, end });
const A = (id: string, center: string, start: string, end: string): SketchEntity => ({ id, kind: 'arc', center, start, end }) as SketchEntity;
const K = (id: string, center: string, radius: number): SketchEntity => ({ id, kind: 'circle', center, radius }) as SketchEntity;
const C = (id: string, kind: string, body: Record<string, unknown>): SketchConstraint => ({ id, enabled: true, constraint: { kind, ...body } }) as SketchConstraint;
const sel = (entity: string) => ({ entity, point: 'self' }) as const;
const mm = (value: number) => ({ expr: `${value} mm` });

type Xy = { x: number; y: number };

async function settle(ctl: ModellingController, ticket: { settled: Promise<unknown> }): Promise<unknown> {
  const out = await ticket.settled;
  await ctl.settled();
  return out;
}

function sketchWith(ctl: ModellingController, entities: SketchEntity[], constraints: SketchConstraint[]) {
  const host = new DocumentSketchHost(ctl, target());
  return { host, batch: { deferred: [], entities, constraints } as SketchBatch };
}

async function open(ctl: ModellingController, entities: SketchEntity[], constraints: SketchConstraint[]): Promise<DocumentSketchHost> {
  const { host, batch } = sketchWith(ctl, entities, constraints);
  const r = host.addEntities(batch);
  if (!r.ok) throw new Error(r.error);
  await settle(ctl, r.ticket);
  return host;
}

/** The solved position of a point, as the sketch shows it now. */
function at(host: DocumentSketchHost, id: string): Xy {
  const e = host.snapshot().entities.find((x) => x.id === id) as { x: number; y: number } | undefined;
  if (!e) throw new Error(`no point ${id}`);
  return { x: e.x, y: e.y };
}

function radiusOf(host: DocumentSketchHost, id: string): number {
  const e = host.snapshot().entities.find((x) => x.id === id) as { radius: number } | undefined;
  if (!e) throw new Error(`no circle ${id}`);
  return e.radius;
}

/** A press at `press`, the pointer moved to `to` in `steps` steps (a real drag), then released. Returns the release outcome. */
async function drag(ctl: ModellingController, host: DocumentSketchHost, id: string, press: Xy, to: Xy, steps = 6) {
  const began = host.dragBegin(id, press);
  expect(began).toEqual({ ok: true });
  for (let i = 1; i <= steps; i++) {
    host.dragMove({ x: press.x + ((to.x - press.x) * i) / steps, y: press.y + ((to.y - press.y) * i) / steps });
    await new Promise((r) => setTimeout(r, 5));
  }
  const end = host.dragEnd();
  expect(end.ok).toBe(true);
  if (!end.ok || !end.ticket) throw new Error('no ticket');
  const outcome = await settle(ctl, end.ticket);
  return outcome as { status: string; error?: string };
}

function expectAt(actual: Xy, expected: Xy, tol = 1e-3): void {
  expect(Math.abs(actual.x - expected.x)).toBeLessThan(tol);
  expect(Math.abs(actual.y - expected.y)).toBeLessThan(tol);
}

describe('a drag of two lines joined at a point, with the perpendicular the app infers (case A)', () => {
  it('the joint dragged from its solved place to (30, 25) ends at (30, 25); one undo returns it', async () => {
    const ctl = setup();
    // The far ends are free, so the joint can reach any place: the perpendicular holds wherever the joint goes.
    const host = await open(ctl, [P('p0', 0, 0), P('p1', 20, 10), P('p2', 10, 25), L('l0', 'p0', 'p1'), L('l1', 'p1', 'p2')], [C('perp', 'perpendicular', { a: 'l0', b: 'l1' })]);
    const before = at(host, 'p1');
    const outcome = await drag(ctl, host, 'p1', before, { x: 30, y: 25 });
    expect(outcome.status).toBe('accepted');
    expectAt(at(host, 'p1'), { x: 30, y: 25 });
    expect(host.undo()).toEqual({ ok: true });
    await ctl.settled();
    expectAt(at(host, 'p1'), before);
  });
});

describe('a rounded square, its bottom side dragged down (case B)', () => {
  /** Two lines and four corner arcs of a 40 x 40 square at (0,0): corners rounded r 5, sides horizontal and vertical. */
  function roundedSquare(): { entities: SketchEntity[]; constraints: SketchConstraint[] } {
    // Corner cut points: each side keeps 5 mm at both ends (the arcs are tangent to both sides).
    const entities: SketchEntity[] = [
      P('b0', 5, 0), P('b1', 35, 0), P('r0', 40, 5), P('r1', 40, 35), P('t0', 35, 40), P('t1', 5, 40), P('l0', 0, 35), P('l1', 0, 5),
      P('c_br', 35, 5), P('c_tr', 35, 35), P('c_tl', 5, 35), P('c_bl', 5, 5),
      L('bottom', 'b0', 'b1'), L('right', 'r0', 'r1'), L('top', 't0', 't1'), L('left', 'l0', 'l1'),
      A('a_br', 'c_br', 'b1', 'r0'), A('a_tr', 'c_tr', 'r1', 't0'), A('a_tl', 'c_tl', 't1', 'l0'), A('a_bl', 'c_bl', 'l1', 'b0'),
    ];
    const constraints: SketchConstraint[] = [
      C('hb', 'horizontal', { line: 'bottom' }), C('ht', 'horizontal', { line: 'top' }),
      C('vr', 'vertical', { line: 'right' }), C('vl', 'vertical', { line: 'left' }),
      C('tb1', 'tangent', { a: 'bottom', b: 'a_br' }), C('tr1', 'tangent', { a: 'right', b: 'a_br' }),
      C('tr2', 'tangent', { a: 'right', b: 'a_tr' }), C('tt1', 'tangent', { a: 'top', b: 'a_tr' }),
      C('tt2', 'tangent', { a: 'top', b: 'a_tl' }), C('tl1', 'tangent', { a: 'left', b: 'a_tl' }),
      C('tl2', 'tangent', { a: 'left', b: 'a_bl' }), C('tb2', 'tangent', { a: 'bottom', b: 'a_bl' }),
      C('rad1', 'radius', { entity: 'a_br', value: mm(5) }), C('rad2', 'radius', { entity: 'a_tr', value: mm(5) }),
      C('rad3', 'radius', { entity: 'a_tl', value: mm(5) }), C('rad4', 'radius', { entity: 'a_bl', value: mm(5) }),
      C('fix', 'fixed', { point: sel('c_tl') }),
    ];
    return { entities, constraints };
  }

  it('the bottom side 4 mm down: the square becomes 40 wide and 44 tall, the corner arcs follow (r 5 kept); one undo', async () => {
    const ctl = setup();
    const { entities, constraints } = roundedSquare();
    const host = await open(ctl, entities, constraints);
    // Hand values: the bottom side moves from y 0 to y -4. The corner arcs keep r 5, so their centres are at y -4 + 5 = 1:
    // the right side runs from (40, 1) up to (40, 35); the top stays at y 40.
    const bottomMid = { x: 20, y: 0 };
    const outcome = await drag(ctl, host, 'bottom', bottomMid, { x: 20, y: -4 });
    expect(outcome.status).toBe('accepted');
    expectAt(at(host, 'b0'), { x: 5, y: -4 });
    expectAt(at(host, 'b1'), { x: 35, y: -4 });
    expectAt(at(host, 'r0'), { x: 40, y: 1 });
    expectAt(at(host, 'r1'), { x: 40, y: 35 });
    expectAt(at(host, 't0'), { x: 35, y: 40 });
    // The corner arc keeps r 5: its centre (35, 1) is 5 from its end (40, 1).
    expectAt(at(host, 'c_br'), { x: 35, y: 1 });
    expect(Math.hypot(at(host, 'r0').x - at(host, 'c_br').x, at(host, 'r0').y - at(host, 'c_br').y)).toBeCloseTo(5, 3);
    expect(host.undo()).toEqual({ ok: true });
    await ctl.settled();
    expectAt(at(host, 'b1'), { x: 35, y: 0 });
  });

  it('the bottom side 1 mm down is reached: the bottom at y -1 and the right side from (40, 4)', async () => {
    const ctl = setup();
    const { entities, constraints } = roundedSquare();
    const host = await open(ctl, entities, constraints);
    const outcome = await drag(ctl, host, 'bottom', { x: 20, y: 0 }, { x: 20, y: -1 });
    expect(outcome.status).toBe('accepted');
    expectAt(at(host, 'b1'), { x: 35, y: -1 });
    // The arc centre is at y -1 + 5 = 4, so the right side starts at (40, 4).
    expectAt(at(host, 'r0'), { x: 40, y: 4 });
  });
});

describe('the matrix: each kind of drag has its hand-calculated end', () => {
  it('a free rectangle corner, origin fixed, sides square: the corner (40, 30) dragged to (50, 35) ends at (50, 35)', async () => {
    const ctl = setup();
    // Sides are horizontal and vertical, so the corner can reach any place with its neighbours following.
    const host = await open(ctl, [P('q0', 0, 0), P('q1', 40, 0), P('q2', 40, 30), P('q3', 0, 30), L('ql0', 'q0', 'q1'), L('ql1', 'q1', 'q2'), L('ql2', 'q2', 'q3'), L('ql3', 'q3', 'q0')], [
      C('h0', 'horizontal', { line: 'ql0' }), C('h2', 'horizontal', { line: 'ql2' }), C('v1', 'vertical', { line: 'ql1' }), C('v3', 'vertical', { line: 'ql3' }),
      C('f0', 'fixed', { point: sel('q0') }),
    ]);
    const outcome = await drag(ctl, host, 'q2', { x: 40, y: 30 }, { x: 50, y: 35 });
    expect(outcome.status).toBe('accepted');
    expectAt(at(host, 'q2'), { x: 50, y: 35 });
    // The sides that meet it follow: q1 moves in x, q3 in y.
    expectAt(at(host, 'q1'), { x: 50, y: 0 });
    expectAt(at(host, 'q3'), { x: 0, y: 35 });
  });

  it('a free side of a rectangle dragged 5 mm to the right: both its ends move 5 mm, the left side stays (40 -> 45)', async () => {
    const ctl = setup();
    const host = await open(ctl, [P('q0', 0, 0), P('q1', 40, 0), P('q2', 40, 30), P('q3', 0, 30), L('ql0', 'q0', 'q1'), L('ql1', 'q1', 'q2'), L('ql2', 'q2', 'q3'), L('ql3', 'q3', 'q0')], [
      C('h0', 'horizontal', { line: 'ql0' }), C('h2', 'horizontal', { line: 'ql2' }), C('v1', 'vertical', { line: 'ql1' }), C('v3', 'vertical', { line: 'ql3' }),
      C('f0', 'fixed', { point: sel('q0') }),
    ]);
    const outcome = await drag(ctl, host, 'ql1', { x: 40, y: 15 }, { x: 45, y: 15 });
    expect(outcome.status).toBe('accepted');
    expectAt(at(host, 'q1'), { x: 45, y: 0 });
    expectAt(at(host, 'q2'), { x: 45, y: 30 });
    expectAt(at(host, 'q0'), { x: 0, y: 0 });
  });

  it('a sized rectangle (60 x 40, corner fixed): its corner dragged 5 mm to the right cannot move, so the release is refused in one line and nothing changes', async () => {
    const ctl = setup();
    const a = sel('pa'), b = sel('pb');
    const host = await open(ctl, [P('pa', 0, 0), P('pb', 60, 0), P('pc', 60, 40), P('pd', 0, 40), L('l1', 'pa', 'pb'), L('l2', 'pb', 'pc'), L('l3', 'pc', 'pd'), L('l4', 'pd', 'pa')], [
      C('fa', 'fixed', { point: a }),
      C('h1', 'horizontal', { line: 'l1' }), C('h3', 'horizontal', { line: 'l3' }), C('v2', 'vertical', { line: 'l2' }), C('v4', 'vertical', { line: 'l4' }),
      C('w', 'horizontalDistance', { a, b, value: mm(60) }), C('hg', 'verticalDistance', { a: b, b: sel('pc'), value: mm(40) }),
    ]);
    // The corner is fixed by the sizes (its place has no freedom), so the drag is refused when it begins.
    const began = host.dragBegin('pc', { x: 60, y: 40 });
    expect(began.ok).toBe(false);
    expectAt(at(host, 'pc'), { x: 60, y: 40 });
    expect(host.snapshot().states.status).toBe('fully');
  });

  it('a line chain: the end c, free, is dragged to (20, 8) with a = (0, 0) and b = (10, 0) fixed by 10 mm lengths: it ends on the 10 mm circle around b nearest the pointer, (17.809, 6.247)', async () => {
    const ctl = setup();
    const host = await open(ctl, [P('ca', 0, 0), P('cb', 10, 0), P('cc', 20, 0), L('cl1', 'ca', 'cb'), L('cl2', 'cb', 'cc')], [
      C('fa', 'fixed', { point: sel('ca') }),
      C('d1', 'distance', { a: sel('ca'), b: sel('cb'), value: mm(10) }),
      C('d2', 'distance', { a: sel('cb'), b: sel('cc'), value: mm(10) }),
      C('hb', 'horizontal', { line: 'cl1' }),
    ]);
    const outcome = await drag(ctl, host, 'cc', { x: 20, y: 0 }, { x: 20, y: 8 });
    expect(outcome.status).toBe('accepted');
    // Direction from b to the pointer: atan2(8, 10). c = b + 10 (cos, sin) = (10 + 7.809, 6.247).
    const angle = Math.atan2(8, 10);
    expectAt(at(host, 'cc'), { x: 10 + 10 * Math.cos(angle), y: 10 * Math.sin(angle) }, 0.02);
    expect(Math.hypot(at(host, 'cc').x - at(host, 'cb').x, at(host, 'cc').y - at(host, 'cb').y)).toBeCloseTo(10, 2);
  });

  it('a slot whose two centres are fixed: its top line dragged 3 mm up cannot move (it is tangent to both arcs): refused, nothing changes', async () => {
    const ctl = setup();
    // Centres (0, 0) and (20, 0), radius 5: the top line at y 5 from (0, 5) to (20, 5), the bottom at y -5.
    const host = await open(ctl, [
      P('s_c1', 0, 0), P('s_c2', 20, 0), P('s_t0', 0, 5), P('s_t1', 20, 5), P('s_b0', 0, -5), P('s_b1', 20, -5),
      L('s_top', 's_t0', 's_t1'), L('s_bot', 's_b0', 's_b1'),
      A('s_a1', 's_c1', 's_b0', 's_t0'), A('s_a2', 's_c2', 's_t1', 's_b1'),
    ], [
      C('f1', 'fixed', { point: sel('s_c1') }), C('f2', 'fixed', { point: sel('s_c2') }),
      C('ht', 'horizontal', { line: 's_top' }), C('hb', 'horizontal', { line: 's_bot' }),
      C('r1', 'radius', { entity: 's_a1', value: mm(5) }), C('r2', 'radius', { entity: 's_a2', value: mm(5) }),
      C('tt', 'tangent', { a: 's_top', b: 's_a1' }), C('tb', 'tangent', { a: 's_bot', b: 's_a1' }),
    ]);
    const outcome = await drag(ctl, host, 's_top', { x: 10, y: 5 }, { x: 10, y: 8 });
    expect(outcome.status).toBe('rejected');
    expectAt(at(host, 's_t0'), { x: 0, y: 5 });
  });

  it('a circle: the rim dragged from (10, 0) to (14, 0) makes the radius 14 (centre (0, 0) kept)', async () => {
    const ctl = setup();
    const host = await open(ctl, [P('kc', 0, 0), K('k1', 'kc', 10)], [C('kf', 'fixed', { point: sel('kc') })]);
    const outcome = await drag(ctl, host, 'k1', { x: 10, y: 0 }, { x: 14, y: 0 });
    expect(outcome.status).toBe('accepted');
    expect(radiusOf(host, 'k1')).toBeCloseTo(14, 3);
    expectAt(at(host, 'kc'), { x: 0, y: 0 });
  });

  it('an unsized circle, rim dragged to 14: the centre stays at (0, 0) (the drag holds it)', async () => {
    const ctl = setup();
    const host = await open(ctl, [P('kc', 0, 0), K('k1', 'kc', 10)], []);
    const outcome = await drag(ctl, host, 'k1', { x: 10, y: 0 }, { x: 14, y: 0 });
    expect(outcome.status).toBe('accepted');
    expect(radiusOf(host, 'k1')).toBeCloseTo(14, 3);
    expectAt(at(host, 'kc'), { x: 0, y: 0 });
  });

  it('an unsized circle, centre dragged to (3, 4): the radius stays 10 (the drag holds it)', async () => {
    const ctl = setup();
    const host = await open(ctl, [P('kc', 0, 0), K('k1', 'kc', 10)], []);
    const outcome = await drag(ctl, host, 'kc', { x: 0, y: 0 }, { x: 3, y: 4 });
    expect(outcome.status).toBe('accepted');
    expectAt(at(host, 'kc'), { x: 3, y: 4 });
    expect(radiusOf(host, 'k1')).toBeCloseTo(10, 3);
  });

  it('a circle by its centre, with its radius 10: the centre dragged to (3, 4) keeps the radius 10', async () => {
    const ctl = setup();
    const host = await open(ctl, [P('kc', 0, 0), K('k1', 'kc', 10)], [C('kr', 'radius', { entity: 'k1', value: mm(10) })]);
    const outcome = await drag(ctl, host, 'kc', { x: 0, y: 0 }, { x: 3, y: 4 });
    expect(outcome.status).toBe('accepted');
    expectAt(at(host, 'kc'), { x: 3, y: 4 });
    expect(radiusOf(host, 'k1')).toBeCloseTo(10, 3);
  });

  it('an arc end: the end (0, 10) of a 10 mm arc about (0, 0) dragged to the circle at 135 degrees, (-7.0711, 7.0711)', async () => {
    const ctl = setup();
    const host = await open(ctl, [P('ac', 0, 0), P('as', 10, 0), P('ae', 0, 10), A('arc', 'ac', 'as', 'ae')], [
      C('af', 'fixed', { point: sel('ac') }),
      C('ar', 'radius', { entity: 'arc', value: mm(10) }),
    ]);
    const to = { x: -10 / Math.SQRT2, y: 10 / Math.SQRT2 };
    const outcome = await drag(ctl, host, 'ae', { x: 0, y: 10 }, to);
    expect(outcome.status).toBe('accepted');
    expectAt(at(host, 'ae'), to, 0.01);
  });

  it('a tangent line and circle: the line slides 5 mm along the tangent (both ends move 5 mm right); dragged 3 mm up it cannot move and is refused', async () => {
    const ctl = setup();
    // The circle centre (0, 0) radius 10, fixed. The line at y -10 from (-20, -10) to (20, -10), tangent to it.
    const base = [P('tc', 0, 0), K('tk', 'tc', 10), P('tl0', -20, -10), P('tl1', 20, -10), L('tln', 'tl0', 'tl1')];
    const cons = [C('tf', 'fixed', { point: sel('tc') }), C('tr', 'radius', { entity: 'tk', value: mm(10) }), C('tt', 'tangent', { a: 'tln', b: 'tk' }), C('th', 'horizontal', { line: 'tln' })];
    const host = await open(ctl, base, cons);
    const slide = await drag(ctl, host, 'tln', { x: 0, y: -10 }, { x: 5, y: -10 });
    expect(slide.status).toBe('accepted');
    expectAt(at(host, 'tl0'), { x: -15, y: -10 });
    expectAt(at(host, 'tl1'), { x: 25, y: -10 });
    const lift = await drag(ctl, host, 'tln', { x: 5, y: -10 }, { x: 5, y: -7 });
    expect(lift.status).toBe('rejected');
    expectAt(at(host, 'tl0'), { x: -15, y: -10 });
  });

  it('a mirrored copy: the right side of a rectangle dragged 5 mm out moves its mirror image 5 mm left (about the fixed axis x 0)', async () => {
    const ctl = setup();
    const ax = [P('ax0', 0, -30), P('ax1', 0, 30), L('axis', 'ax0', 'ax1')];
    const rect = [P('r0', 10, 0), P('r1', 30, 0), P('r2', 30, 20), P('r3', 10, 20), L('rb', 'r0', 'r1'), L('rr', 'r1', 'r2'), L('rt', 'r2', 'r3'), L('rl', 'r3', 'r0')];
    const mirror = [P('q0', -10, 0), P('q1', -30, 0), P('q2', -30, 20), P('q3', -10, 20), L('qb', 'q0', 'q1'), L('qr', 'q1', 'q2'), L('qt', 'q2', 'q3'), L('ql', 'q3', 'q0')];
    const cons = [
      C('afx', 'fixed', { point: sel('ax0') }), C('afy', 'fixed', { point: sel('ax1') }), C('vax', 'vertical', { line: 'axis' }),
      C('fr0', 'fixed', { point: sel('r0') }), C('fr3', 'fixed', { point: sel('r3') }),
      C('hb', 'horizontal', { line: 'rb' }), C('ht', 'horizontal', { line: 'rt' }), C('vr', 'vertical', { line: 'rr' }), C('vl', 'vertical', { line: 'rl' }),
      C('s0', 'symmetric', { a: sel('r0'), b: sel('q0'), about: 'axis' }), C('s1', 'symmetric', { a: sel('r1'), b: sel('q1'), about: 'axis' }),
      C('s2', 'symmetric', { a: sel('r2'), b: sel('q2'), about: 'axis' }), C('s3', 'symmetric', { a: sel('r3'), b: sel('q3'), about: 'axis' }),
    ];
    const host = await open(ctl, [...ax, ...rect, ...mirror], cons);
    const outcome = await drag(ctl, host, 'rr', { x: 30, y: 10 }, { x: 35, y: 10 });
    expect(outcome.status).toBe('accepted');
    expectAt(at(host, 'r1'), { x: 35, y: 0 });
    expectAt(at(host, 'r2'), { x: 35, y: 20 });
    expectAt(at(host, 'q1'), { x: -35, y: 0 });
    expectAt(at(host, 'q2'), { x: -35, y: 20 });
  });
});
