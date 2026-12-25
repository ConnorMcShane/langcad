// DocumentSketchHost over the real document, the real regenerator and the real planegcs solver, in process (P3-02).
// Covers: entities and constraints, a proved conflict rolled back with its reason, undo and redo inside the sketch,
// cancel leaving the document as it was, finish as one document undo step, and editing a sketch that has dependants.

import { afterEach, describe, expect, it } from 'vitest';
import { addFeature, type Feature, type ModelDocument, type SketchFeature } from '@cad/document';
import { createInProcessClient, type InProcessClient } from '@cad/kernel/testing';
import { createInProcessSolverEndpoint, createSolverClient } from '@cad/solver';
import { createBodyCatalog } from '../viewport/body-catalog';
import { frameFromReferencePlane } from '../sketch/plane/frame';
import type { SketchBatch, SketchEntity, SketchConstraint } from '../sketch/model/types';
import { KernelGeometry } from '@cad/engine';
import { createModellingController } from './modelling-controller';
import type { ModellingController } from './modelling-types';
import { DocumentSketchHost, type SketchTarget } from './document-sketch-host';
import { SketchSolverAdapter } from '@cad/engine';
import { emptyDocument } from '@cad/document';

const live: InProcessClient[] = [];
const controllers: ModellingController[] = [];

afterEach(async () => {
  for (const c of controllers.splice(0)) await c.dispose();
  for (const l of live.splice(0)) await l.client.dispose();
});

function setup(document: ModelDocument = emptyDocument()): ModellingController {
  const kernel = createInProcessClient({});
  live.push(kernel);
  const ctl = createModellingController({
    kernel: new KernelGeometry(kernel.client),
    solver: new SketchSolverAdapter(createSolverClient(createInProcessSolverEndpoint, {})),
    catalog: createBodyCatalog(),
    document,
  });
  controllers.push(ctl);
  return ctl;
}

function target(overrides: Partial<SketchTarget> = {}): SketchTarget {
  return {
    sketchId: 's1',
    isNew: true,
    name: 'Sketch 1',
    plane: { kind: 'origin', plane: 'XY' },
    frame: frameFromReferencePlane('plane-xy'),
    entities: [],
    constraints: [],
    ...overrides,
  };
}

const P = (id: string, x: number, y: number): SketchEntity => ({ id, kind: 'point', x, y });
const L = (id: string, start: string, end: string): SketchEntity => ({ id, kind: 'line', start, end });
const C = (id: string, kind: SketchConstraint['constraint']['kind'], body: Record<string, unknown>): SketchConstraint =>
  ({ id, enabled: true, constraint: { kind, ...body } }) as SketchConstraint;

/** A rectangle drawn 60 by 40 from the origin, with its width and height dimensioned. */
function rectangleBatch(width = '60 mm', height = '40 mm'): SketchBatch {
  const a = { entity: 'pa', point: 'self' } as const;
  const b = { entity: 'pb', point: 'self' } as const;
  return {
    deferred: [],
    entities: [P('pa', 0, 0), P('pb', 60, 0), P('pc', 60, 40), P('pd', 0, 40), L('l1', 'pa', 'pb'), L('l2', 'pb', 'pc'), L('l3', 'pc', 'pd'), L('l4', 'pd', 'pa')],
    constraints: [
      C('fa', 'fixed', { point: a }),
      C('h1', 'horizontal', { line: 'l1' }),
      C('h3', 'horizontal', { line: 'l3' }),
      C('v2', 'vertical', { line: 'l2' }),
      C('v4', 'vertical', { line: 'l4' }),
      C('w', 'horizontalDistance', { a, b, value: { expr: width } }),
      C('hg', 'verticalDistance', { a: b, b: { entity: 'pc', point: 'self' }, value: { expr: height } }),
    ],
  };
}

const sketchOf = (ctl: ModellingController, id = 's1'): SketchFeature | undefined =>
  ctl.store.getState().document.features.find((f): f is SketchFeature => f.id === id && f.kind === 'sketch');

async function settleAll(ticket: { settled: Promise<unknown> }) {
  return ticket.settled;
}

describe('DocumentSketchHost', () => {
  it('draws a dimensioned rectangle, solves it, and stores the solved points', async () => {
    const ctl = setup();
    const host = new DocumentSketchHost(ctl, target());
    const r = host.addEntities(rectangleBatch());
    if (!r.ok) throw new Error(r.error);
    expect(await settleAll(r.ticket)).toEqual({ status: 'accepted' });
    await ctl.settled();
    expect(host.snapshot().states.status).toBe('fully');
    expect(host.snapshot().states.dof).toBe(0);
    const pc = host.snapshot().entities.find((e) => e.id === 'pc');
    expect(pc).toMatchObject({ x: 60, y: 40 });
    expect(host.snapshot().pending).toBe(0);
  });

  it('refuses a synchronous mistake at once and changes nothing', () => {
    const ctl = setup();
    const host = new DocumentSketchHost(ctl, target());
    const bad = host.addEntities({ deferred: [], entities: [L('l9', 'nope', 'nada')], constraints: [] });
    expect(bad.ok).toBe(false);
    expect(host.snapshot().entities).toHaveLength(0);
  });

  it('rejects a proved conflict with its reason, and rolls the sketch back to the last good shape', async () => {
    const ctl = setup();
    const host = new DocumentSketchHost(ctl, target());
    const r = host.addEntities(rectangleBatch());
    if (!r.ok) throw new Error(r.error);
    await settleAll(r.ticket);
    await ctl.settled();
    // A second width of 80 contradicts the first.
    const conflict = host.addEntities({
      deferred: [],
      entities: [],
      constraints: [C('w2', 'horizontalDistance', { a: { entity: 'pa', point: 'self' }, b: { entity: 'pb', point: 'self' }, value: { expr: '80 mm' } })],
    });
    if (!conflict.ok) throw new Error(conflict.error);
    const outcome = await settleAll(conflict.ticket);
    expect(outcome).toMatchObject({ status: 'rejected' });
    await ctl.settled();
    expect(host.snapshot().constraints.some((c) => c.id === 'w2')).toBe(false);
    expect(host.snapshot().states.status).toBe('fully');
    expect(host.snapshot().entities.find((e) => e.id === 'pb')).toMatchObject({ x: 60, y: 0 });
  });

  it('a dimension edit that resizes the shape is solved, and undo inside the sketch restores the old size', async () => {
    const ctl = setup();
    const host = new DocumentSketchHost(ctl, target());
    const r = host.addEntities(rectangleBatch());
    if (!r.ok) throw new Error(r.error);
    await settleAll(r.ticket);
    await ctl.settled();
    const e = host.editDimension('w', '80');
    if (!e.ok) throw new Error(e.error);
    expect(await settleAll(e.ticket)).toEqual({ status: 'accepted' });
    await ctl.settled();
    expect(host.snapshot().entities.find((x) => x.id === 'pc')).toMatchObject({ x: 80, y: 40 });
    expect(host.undo().ok).toBe(true);
    await ctl.settled();
    await new Promise((res) => setTimeout(res, 0));
    await ctl.settled();
    expect(host.snapshot().entities.find((x) => x.id === 'pc')).toMatchObject({ x: 60, y: 40 });
    expect(host.redo().ok).toBe(true);
    await ctl.settled();
    await new Promise((res) => setTimeout(res, 0));
    await ctl.settled();
    expect(host.snapshot().entities.find((x) => x.id === 'pc')).toMatchObject({ x: 80, y: 40 });
  });

  it('a fixed shape refuses the grab with the reason; a free line moves as one undo step', async () => {
    const ctl = setup();
    const fixed = new DocumentSketchHost(ctl, target());
    const r = fixed.addEntities(rectangleBatch());
    if (!r.ok) throw new Error(r.error);
    await settleAll(r.ticket);
    await ctl.settled();
    const side = fixed.snapshot().entities.find((x) => x.kind === 'line')!.id;
    const refused = fixed.dragBegin(side);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error).toMatch(/cannot move: its constraints fix it/);

    const free = new DocumentSketchHost(ctl, { ...target(), sketchId: 'free', name: 'Sketch 2' });
    const f = free.addEntities({
      deferred: [],
      entities: [P('fa', 0, 0), P('fb', 10, 0), L('fl', 'fa', 'fb')],
      constraints: [],
    });
    if (!f.ok) throw new Error(f.error);
    await settleAll(f.ticket);
    await ctl.settled();
    expect(free.dragBegin('fl').ok).toBe(true);
    free.dragMove({ x: 5, y: 5 });
    const done = free.dragEnd();
    expect(done.ok).toBe(true);
    if (done.ok && done.ticket) await settleAll(done.ticket);
    await ctl.settled();
    expect(free.snapshot().pending).toBe(0);
    expect(free.snapshot().entities.find((x) => x.id === 'fa')).toMatchObject({ x: 5, y: 5 });
    expect(free.snapshot().entities.find((x) => x.id === 'fb')).toMatchObject({ x: 15, y: 5 });
  });

  it('an undo pressed while an edit is still solving queues, and runs once the sketch is idle', async () => {
    const ctl = setup();
    const host = new DocumentSketchHost(ctl, target());
    const r = host.addEntities(rectangleBatch());
    if (!r.ok) throw new Error(r.error);
    await settleAll(r.ticket);
    await ctl.settled();
    const e = host.editDimension('w', '80');
    if (!e.ok) throw new Error(e.error);
    // Pressed before the solve of the edit has come back: queued, not refused.
    expect(host.undo()).toEqual({ ok: true });
    await settleAll(e.ticket);
    await ctl.settled();
    await new Promise((res) => setTimeout(res, 0));
    await ctl.settled();
    expect(host.snapshot().pending).toBe(0);
    expect(host.snapshot().entities.find((x) => x.id === 'pc')).toMatchObject({ x: 60, y: 40 });
  });

  it('a dimension can use a parameter from the document', async () => {
    const ctl = setup();
    const p = await ctl.addParameter('width', 'length', '60 mm');
    expect(p.ok).toBe(true);
    const host = new DocumentSketchHost(ctl, target());
    const r = host.addEntities(rectangleBatch('width / 2 * 2', '40 mm'));
    if (!r.ok) throw new Error(r.error);
    expect(await settleAll(r.ticket)).toEqual({ status: 'accepted' });
    await ctl.settled();
    expect(host.snapshot().entities.find((x) => x.id === 'pc')).toMatchObject({ x: 60, y: 40 });
  });

  it('cancel leaves the document exactly as it was', async () => {
    const ctl = setup();
    const host = new DocumentSketchHost(ctl, target());
    const r = host.addEntities(rectangleBatch());
    if (!r.ok) throw new Error(r.error);
    await settleAll(r.ticket);
    await ctl.settled();
    host.discard();
    await ctl.settled();
    expect(ctl.store.getState().document.features).toHaveLength(0);
    expect(ctl.store.getState().preview).toBeNull();
    expect(ctl.getState().canUndo).toBe(false);
  });

  it('finish makes the whole sketch one undo step outside the sketch', async () => {
    const ctl = setup();
    const host = new DocumentSketchHost(ctl, target());
    const r = host.addEntities(rectangleBatch());
    if (!r.ok) throw new Error(r.error);
    const e = host.editDimension('w', '70');
    if (!e.ok) throw new Error(e.error);
    await settleAll(e.ticket);
    const done = await host.finish();
    expect(done).toEqual({ ok: true });
    await ctl.settled();
    expect(sketchOf(ctl)).toBeDefined();
    expect(ctl.getState().canUndo).toBe(true);
    expect(await ctl.undo()).toBe(true);
    await ctl.settled();
    expect(ctl.store.getState().document.features).toHaveLength(0);
  });

  it('editing a sketch with a dependant keeps the dependant, and finish rebuilds it', async () => {
    const seeded: Feature = {
      id: 's1',
      kind: 'sketch',
      name: 'Sketch 1',
      suppressed: false,
      plane: { kind: 'origin', plane: 'XY' },
      entities: [],
      constraints: [],
    } as Feature;
    const ctl = setup(addFeature(emptyDocument(), seeded));
    const first = new DocumentSketchHost(ctl, target({ isNew: false, entities: [], constraints: [] }));
    const r = first.addEntities(rectangleBatch());
    if (!r.ok) throw new Error(r.error);
    await settleAll(r.ticket);
    expect((await first.finish()).ok).toBe(true);
    await ctl.settled();
    expect(ctl.getState().sketches.get('s1')?.regions.length ?? 0).toBeGreaterThan(0);

    const again = new DocumentSketchHost(ctl, target({ isNew: false, entities: sketchOf(ctl)!.entities as SketchEntity[], constraints: sketchOf(ctl)!.constraints as SketchConstraint[] }));
    const e = again.editDimension('w', '80');
    if (!e.ok) throw new Error(e.error);
    await settleAll(e.ticket);
    expect((await again.finish()).ok).toBe(true);
    await ctl.settled();
    expect(ctl.getState().error).toBeNull();
    expect(sketchOf(ctl)?.constraints.find((c) => c.id === 'w')?.constraint).toMatchObject({ value: { expr: '80 mm' } });
  });
});

describe('DocumentSketchHost grabs a side of a free rectangle', () => {
  it('the side moves with the pointer, its ends move together, and one undo returns it', async () => {
    const ctl = setup();
    const host = new DocumentSketchHost(ctl, target());
    const free = { deferred: [], constraints: [] as SketchConstraint[], entities: [P('q1', -30, -20), P('q2', 30, -20), P('q3', 30, 20), P('q4', -30, 20), L('ql1', 'q1', 'q2'), L('ql2', 'q2', 'q3'), L('ql3', 'q3', 'q4'), L('ql4', 'q4', 'q1')] } as SketchBatch;
    const r = host.addEntities(free);
    if (!r.ok) throw new Error(r.error);
    await settleAll(r.ticket);
    await ctl.settled();
    const pts = () => Object.fromEntries(host.snapshot().entities.filter((e) => e.kind === 'point').map((e) => [e.id, [(e as { x: number }).x, (e as { y: number }).y]]));
    expect(host.dragBegin('ql3', { x: 0, y: 20 })).toEqual({ ok: true });
    host.dragMove({ x: 0, y: 28 });
    const end = host.dragEnd();
    expect(end.ok).toBe(true);
    if (end.ok && end.ticket) await settleAll(end.ticket);
    await ctl.settled();
    expect(pts()).toEqual({ q1: [-30, -20], q2: [30, -20], q3: [30, 28], q4: [-30, 28] });
    expect(host.undo()).toEqual({ ok: true });
    await ctl.settled();
    expect(pts()).toEqual({ q1: [-30, -20], q2: [30, -20], q3: [30, 20], q4: [-30, 20] });
  });
  it('P3-03b: a dragged size label is stored on its constraint, the geometry does not move, and one undo removes it', async () => {
    const ctl = setup();
    const host = new DocumentSketchHost(ctl, target());
    const r = host.addEntities(rectangleBatch());
    if (!r.ok) throw new Error(r.error);
    await settleAll(r.ticket);
    await ctl.settled();
    const before = JSON.stringify(host.snapshot().entities);
    const moved = host.moveLabel('w', { x: 4, y: -2 });
    if (!moved.ok) throw new Error(moved.error);
    expect(await settleAll(moved.ticket)).toEqual({ status: 'accepted' });
    await ctl.settled();
    expect(host.snapshot().constraints.find((c) => c.id === 'w')).toMatchObject({ labelOffset: { dx: 4, dy: -2 } });
    expect(JSON.stringify(host.snapshot().entities)).toBe(before);
    expect(host.snapshot().states.status).toBe('fully');
    // A second drag adds to the first; a drag that did not move makes no ticket.
    const again = host.moveLabel('w', { x: 1, y: 0 });
    if (!again.ok) throw new Error(again.error);
    await settleAll(again.ticket);
    await ctl.settled();
    expect(host.snapshot().constraints.find((c) => c.id === 'w')).toMatchObject({ labelOffset: { dx: 5, dy: -2 } });
    expect(host.undo().ok).toBe(true);
    await ctl.settled();
    expect(host.snapshot().constraints.find((c) => c.id === 'w')).toMatchObject({ labelOffset: { dx: 4, dy: -2 } });
    expect(host.moveLabel('nope', { x: 1, y: 1 })).toMatchObject({ ok: false });
  });

});

/**
 * A refused preview with no edit to remove (b9d6312, on main through this branch): the host must send the same model once,
 * not again and again, and a later edit must still be solved. The document is the real controller; only its preview can
 * be made to refuse.
 */
describe('a refused preview is not sent again without end', () => {
  function refusing(ctl: ModellingController) {
    const refuse = { on: true, sent: 0 };
    const refusal = { status: 'refused', code: 'INTERNAL', message: 'refused for the test' } as Awaited<ReturnType<ModellingController['preview']>>;
    const port = new Proxy(ctl, {
      get(t, p) {
        if (p === 'preview') {
          return (label: string, change: Parameters<ModellingController['preview']>[1]) => {
            refuse.sent++;
            // Macrotask-paced: a loop of re-sends would show up as a count, not as a hang of the test's own timer.
            if (refuse.on) return new Promise<typeof refusal>((r) => setTimeout(() => r(refusal), 0));
            return t.preview(label, change);
          };
        }
        const v: unknown = Reflect.get(t, p, t);
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v;
      },
    }) as ModellingController;
    return { port, refuse };
  }

  it('a refused model with no pending edit is sent once, and a later edit is still solved', async () => {
    const ctl = setup();
    const { port, refuse } = refusing(ctl);
    const host = new DocumentSketchHost(port, target());
    await new Promise((r) => setTimeout(r, 100));
    expect(refuse.sent).toBe(1);
    refuse.on = false;
    const r = host.addEntities(rectangleBatch());
    if (!r.ok) throw new Error(r.error);
    expect(await settleAll(r.ticket)).toEqual({ status: 'accepted' });
    await ctl.settled();
    expect(host.snapshot().states.status).toBe('fully');
    expect(host.snapshot().entities.find((e) => e.id === 'pc')).toMatchObject({ x: 60, y: 40 });
    host.discard();
  });

  it('a refused edit is rejected with its reason, the sketch stays usable, and the refusal is sent a bounded number of times', async () => {
    const ctl = setup();
    const { port, refuse } = refusing(ctl);
    refuse.on = false;
    const host = new DocumentSketchHost(port, target());
    await new Promise((r) => setTimeout(r, 20));
    refuse.on = true;
    const before = refuse.sent;
    const r = host.addEntities(rectangleBatch());
    if (!r.ok) throw new Error(r.error);
    const outcome = await settleAll(r.ticket);
    expect(outcome).toMatchObject({ status: 'rejected' });
    await new Promise((r2) => setTimeout(r2, 50));
    // One send for the edit, one for the same model once the edit is removed. No more.
    expect(refuse.sent - before).toBeLessThanOrEqual(2);
    refuse.on = false;
    const again = host.addEntities(rectangleBatch());
    if (!again.ok) throw new Error(again.error);
    expect(await settleAll(again.ticket)).toEqual({ status: 'accepted' });
    await ctl.settled();
    expect(host.snapshot().states.status).toBe('fully');
    host.discard();
  });
});
