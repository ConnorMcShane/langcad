// P3-04g with the real solver: a pattern made by the planners has no fixed relation on its original or its centre. The
// original is held by the user's own sizes (or stays free), and the copies hang on it. Each expected value is worked out
// by hand in its comment. The size edits go through DocumentStore.apply, the path a user's edit takes; the free drag goes
// through the document host, as in sketch-drag.test.ts.
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { addFeature, DocumentStore, emptyDocument, type ModelDocument, type SketchFeature } from '@cad/document';
import { FakeKernel } from '@cad/document/testing';
import { createInProcessSolverEndpoint, createSolverClient } from '@cad/solver';
import { createInProcessClient, type InProcessClient } from '@cad/kernel/testing';
import { createBodyCatalog } from '../viewport/body-catalog';
import { frameFromReferencePlane } from '../sketch/plane/frame';
import { resolveSketch } from '../sketch/geometry/resolve';
import { createIdSource, type SketchBatch, type SketchConstraint, type SketchEntity } from '../sketch/model/types';
import { planCircularPattern } from '../sketch/edit/circular-pattern';
import { planLinearPattern } from '../sketch/edit/pattern';
import { KernelGeometry } from './kernel-adapter';
import { createModellingController, type ModellingController } from './modelling-controller';
import { DocumentSketchHost, type SketchTarget } from './document-sketch-host';
import { SketchSolverAdapter } from './sketch-solver-adapter';

type Ent = SketchFeature['entities'][number];
type Con = SketchFeature['constraints'][number];

const adapter = new SketchSolverAdapter(createSolverClient(createInProcessSolverEndpoint, {}));
afterAll(() => adapter.dispose?.());

const P = (id: string, x: number, y: number): SketchEntity => ({ id, kind: 'point', x, y });
const L = (id: string, start: string, end: string): SketchEntity => ({ id, kind: 'line', start, end });
const K = (id: string, center: string, radius: number): SketchEntity => ({ id, kind: 'circle', center, radius });
const C = (id: string, kind: string, body: Record<string, unknown>): SketchConstraint => ({ id, enabled: true, constraint: { kind, ...body } }) as SketchConstraint;
const sel = (entity: string) => ({ entity, point: 'self' }) as const;
const mm = (value: number) => ({ expr: `${value} mm` });

/** A 100 by 60 plate from (0, 0): its corner fixed, sides horizontal and vertical, two lengths. The user's own relations. */
function plate(): { entities: SketchEntity[]; constraints: SketchConstraint[] } {
  return {
    entities: [P('q0', 0, 0), P('q1', 100, 0), P('q2', 100, 60), P('q3', 0, 60), L('bottom', 'q0', 'q1'), L('right', 'q1', 'q2'), L('top', 'q2', 'q3'), L('left', 'q3', 'q0')],
    constraints: [
      C('pf', 'fixed', { point: sel('q0') }),
      C('ph1', 'horizontal', { line: 'bottom' }),
      C('ph2', 'horizontal', { line: 'top' }),
      C('pv1', 'vertical', { line: 'right' }),
      C('pv2', 'vertical', { line: 'left' }),
      C('pw', 'distance', { a: sel('q0'), b: sel('q1'), value: mm(100) }),
      C('pheight', 'distance', { a: sel('q0'), b: sel('q3'), value: mm(60) }),
    ],
  };
}

/** A centre point (or hole centre) placed by two sizes from the left and the bottom side. */
function placedBy(id: string, x: number, y: number, fromLeft: number, fromBottom: number): { entities: SketchEntity[]; constraints: SketchConstraint[] } {
  return {
    entities: [P(id, x, y)],
    constraints: [
      C(`${id}-left`, 'distanceToLine', { a: sel(id), line: 'left', value: mm(fromLeft) }),
      C(`${id}-bottom`, 'distanceToLine', { a: sel(id), line: 'bottom', value: mm(fromBottom) }),
    ],
  };
}

function docWith(entities: Ent[], constraints: Con[]): ModelDocument {
  return addFeature(emptyDocument('doc-p3-04g', 'P3-04g pattern holds'), {
    id: 's1',
    name: 'Sketch 1',
    kind: 'sketch',
    suppressed: false,
    plane: { kind: 'origin', plane: 'XY' },
    entities,
    constraints,
  });
}

/** Changes the expression of one size of sketch s1 (the one with the given constraint id). */
function resize(id: string, expr: string) {
  return (d: ModelDocument): ModelDocument => ({
    ...d,
    features: d.features.map((f) =>
      f.id !== 's1' || f.kind !== 'sketch'
        ? f
        : { ...f, constraints: f.constraints.map((k) => (k.id === id ? ({ ...k, constraint: { ...k.constraint, value: { expr } } } as Con) : k)) },
    ),
  });
}

/** Changes the first size of the given value (the spacing of a pattern is a distance with that expression). */
function resizeFirst(match: (k: Con) => boolean, expr: string) {
  return (d: ModelDocument): ModelDocument => {
    let done = false;
    return {
      ...d,
      features: d.features.map((f) => {
        if (f.id !== 's1' || f.kind !== 'sketch') return f;
        return {
          ...f,
          constraints: f.constraints.map((k) => {
            if (done || !match(k)) return k;
            done = true;
            return { ...k, constraint: { ...k.constraint, value: { expr } } } as Con;
          }),
        };
      }),
    };
  };
}

const copyCentres = (batch: SketchBatch): string[] =>
  batch.entities.flatMap((e) => (e.kind === 'circle' && !e.construction ? [e.center] : []));

/** The planned row or ring added to the base sketch. */
function linearRow(base: { entities: SketchEntity[]; constraints: SketchConstraint[] }, picks: string[]) {
  const res = planLinearPattern({
    sketch: resolveSketch(base.entities),
    entities: base.entities,
    picks,
    direction: { kind: 'horizontal' },
    count: [5, 1],
    distance: [12, 0],
    ids: createIdSource(100),

  });
  if ('error' in res) throw new Error(res.error);
  return res.batch;
}

function ring(base: { entities: SketchEntity[]; constraints: SketchConstraint[] }, picks: string[], centre: string) {
  const res = planCircularPattern({
    sketch: resolveSketch(base.entities),
    entities: base.entities,

    picks,
    centre,
    count: 6,
    angle: 360,
    ids: createIdSource(200),
  });
  if ('error' in res) throw new Error(res.error);
  return res.batch;
}

function merged(base: { entities: SketchEntity[]; constraints: SketchConstraint[] }, batch: SketchBatch) {
  return { entities: [...base.entities, ...batch.entities] as Ent[], constraints: [...base.constraints, ...batch.constraints] as Con[] };
}

/** Regenerates the document through a store and returns the solved points of sketch s1. */
async function solvedAfter(store: DocumentStore, edit: (d: ModelDocument) => ModelDocument): Promise<Record<string, { x: number; y: number }>> {
  const run = await store.apply('edit', 'user', edit);
  const sk = (run ?? store.result)?.current.sketches.get('s1');
  if (!sk) throw new Error('no sketch output');
  return sk.points;
}

/** A row of five holes: the original by sizes 15 mm from the left and 30 mm from the bottom, radius 3, spacing 12. */
function rowDocument(): { doc: ModelDocument; batch: SketchBatch } {
  const base = { entities: [...plate().entities, ...placedBy('pa', 15, 30, 15, 30).entities, K('h0', 'pa', 3)], constraints: [...plate().constraints, ...placedBy('pa', 15, 30, 15, 30).constraints, C('hr', 'radius', { entity: 'h0', value: mm(3) })] };
  const batch = linearRow(base, ['h0']);
  const all = merged(base, batch);
  return { doc: docWith(all.entities, all.constraints), batch };
}

/** A ring of six holes: the centre (40, 30) placed by sizes 40 from the left and 30 from the bottom; the original 10 mm from it and 30 from the bottom (so its angle is placed too). */
function ringDocument(): { doc: ModelDocument; batch: SketchBatch } {
  const c = placedBy('pc', 40, 30, 40, 30);
  const base = {
    entities: [...plate().entities, ...c.entities, P('ph', 50, 30), K('h0', 'ph', 3)],
    constraints: [...plate().constraints, ...c.constraints, C('hd', 'distance', { a: sel('pc'), b: sel('ph'), value: mm(10) }), C('hy', 'distanceToLine', { a: sel('ph'), line: 'bottom', value: mm(30) }), C('hr', 'radius', { entity: 'h0', value: mm(3) })],
  };
  const batch = ring(base, ['h0'], 'pc');
  const all = merged(base, batch);
  return { doc: docWith(all.entities, all.constraints), batch };
}

const near = (a: number, b: number, tol = 1e-3) => expect(Math.abs(a - b), `${a} vs ${b}`).toBeLessThan(tol);

describe('P3-04g: a pattern is made with no fixed relation on its original or its centre', () => {
  it('the planners add no fixed relation, with the sketch relations given', () => {
    const row = rowDocument().batch;
    const ringBatch = ringDocument().batch;
    expect(row.constraints.some((k) => k.constraint.kind === 'fixed')).toBe(false);
    expect(ringBatch.constraints.some((k) => k.constraint.kind === 'fixed')).toBe(false);
  });
});

describe('P3-04g: the original placed by two sizes holds the copies (real solver, DocumentStore)', () => {
  it('(a) a row of five holes, the hole 15 mm from the left edge: the edge distance 15 to 20 moves all holes by 5', async () => {
    const { doc, batch } = rowDocument();
    const store = new DocumentStore({ kernel: new FakeKernel(), solver: adapter as never, document: doc });
    await store.rebuild();
    const before = store.result!.current.sketches.get('s1')!.points;
    const centres = [{ id: 'pa' }, ...copyCentres(batch).map((id) => ({ id }))].map((x) => x.id);
    expect(centres.length).toBe(5);
    // Hand check: the original at x 15, copies at 27, 39, 51, 63 (spacing 12).
    near(before.pa!.x, 15);
    near(before[copyCentres(batch)[3]!]!.x, 63);
    const after = await solvedAfter(store, resize('pa-left', '20 mm'));
    // Hand check: 20, then 32, 44, 56, 68. Every hole moved by 5 in x and none in y.
    near(after.pa!.x, 20);
    near(after.pa!.y, 30);
    copyCentres(batch).forEach((id, i) => {
      near(after[id]!.x, 32 + 12 * i);
      near(after[id]!.y, 30);
    });
  });

  it('(b) a ring of six holes, its centre 40 mm from the left edge: the edge distance 40 to 45 moves the ring by 5', async () => {
    const { doc, batch } = ringDocument();
    const store = new DocumentStore({ kernel: new FakeKernel(), solver: adapter as never, document: doc });
    await store.rebuild();
    const before = store.result!.current.sketches.get('s1')!.points;
    near(before.pc!.x, 40);
    const after = await solvedAfter(store, resize('pc-left', '45 mm'));
    // Hand check: the centre at (45, 30); every copy keeps its 10 mm radius and moves with it by +5 in x.
    near(after.pc!.x, 45);
    near(after.pc!.y, 30);
    copyCentres(batch).forEach((id) => {
      const d0 = before[id]!;
      const d1 = after[id]!;
      near(d1.x - d0.x, 5);
      near(d1.y - d0.y, 0);
    });
  });

  it('(d) the spacing changed from 12 to 14: the original stays where its sizes put it, the copies step 14 apart', async () => {
    const { doc, batch } = rowDocument();
    const store = new DocumentStore({ kernel: new FakeKernel(), solver: adapter as never, document: doc });
    await store.rebuild();
    const after = await solvedAfter(store, resizeFirst((k) => k.constraint.kind === 'distance' && (k.constraint as { value?: { expr: string } }).value?.expr === '12 mm', '14 mm'));
    // Hand check: the original stays at x 15 (its sizes); the copies at 29, 43, 57, 71.
    near(after.pa!.x, 15);
    near(after.pa!.y, 30);
    copyCentres(batch).forEach((id, i) => {
      near(after[id]!.x, 29 + 14 * i);
      near(after[id]!.y, 30);
    });
  });
});

// (c) the original free: a drag of it moves the copies with it. The host's drag, on the real solver.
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

type Xy = { x: number; y: number };

async function open(ctl: ModellingController, entities: SketchEntity[], constraints: SketchConstraint[]): Promise<DocumentSketchHost> {
  const host = new DocumentSketchHost(ctl, target());
  const r = host.addEntities({ deferred: [], entities, constraints } as SketchBatch);
  if (!r.ok) throw new Error(r.error);
  await r.ticket.settled;
  await ctl.settled();
  return host;
}

function at(host: DocumentSketchHost, id: string): Xy {
  const e = host.snapshot().entities.find((x) => x.id === id) as { x: number; y: number } | undefined;
  if (!e) throw new Error(`no point ${id}`);
  return { x: e.x, y: e.y };
}

async function drag(ctl: ModellingController, host: DocumentSketchHost, id: string, press: Xy, to: Xy, steps = 6) {
  expect(host.dragBegin(id, press)).toEqual({ ok: true });
  for (let i = 1; i <= steps; i++) {
    host.dragMove({ x: press.x + ((to.x - press.x) * i) / steps, y: press.y + ((to.y - press.y) * i) / steps });
    await new Promise((r) => setTimeout(r, 5));
  }
  const end = host.dragEnd();
  expect(end.ok).toBe(true);
  if (!end.ok || !end.ticket) throw new Error('no ticket');
  await end.ticket.settled;
  await ctl.settled();
}

describe('P3-04g (c): the original free, dragged: the copies follow (real solver, document host)', () => {
  it('a free hole at (15, 30) in a row of five, dragged to (18, 33): the copies follow to x 30, 42, 54, 66 at y 33', async () => {
    // The row is made with the sketch relations given, and no size on the original: it has two ways to move.
    const base = { entities: [P('pa', 15, 30), K('h0', 'pa', 3)] as SketchEntity[], constraints: [] as SketchConstraint[] };
    const batch = linearRow(base, ['h0']);
    const ctl = setup();
    const all = merged(base, batch);
    const host = await open(ctl, all.entities, all.constraints);
    await drag(ctl, host, 'pa', { x: 15, y: 30 }, { x: 18, y: 33 });
    near(at(host, 'pa').x, 18);
    near(at(host, 'pa').y, 33);
    copyCentres(batch).forEach((id, i) => {
      near(at(host, id).x, 30 + 12 * i);
      near(at(host, id).y, 33);
    });
  });
});
