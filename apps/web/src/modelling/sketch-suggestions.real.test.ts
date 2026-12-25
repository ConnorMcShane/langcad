// Automatic suggestions in the document host, over the real solver (P3-12). A suggestion the solver flags as redundant
// or conflicting is dropped, and the rest of its batch (the line it came with) is kept as one ticket. A request the
// user made is never dropped: it is refused, as before.

import { afterEach, describe, expect, it } from 'vitest';
import { emptyDocument, type ModelDocument } from '@cad/document';
import { createInProcessClient, type InProcessClient } from '@cad/kernel/testing';
import { createInProcessSolverEndpoint, createSolverClient } from '@cad/solver';
import { createBodyCatalog } from '../viewport/body-catalog';
import { frameFromReferencePlane } from '../sketch/plane/frame';
import type { SketchBatch, SketchConstraint, SketchEntity } from '../sketch/model/types';
import { KernelGeometry } from '@cad/engine';
import { createModellingController } from './modelling-controller';
import type { ModellingController } from './modelling-types';
import { DocumentSketchHost, type SketchTarget } from './document-sketch-host';
import { SketchSolverAdapter } from '@cad/engine';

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
const K = (id: string, constraint: SketchConstraint['constraint']): SketchConstraint => ({ id, enabled: true, constraint });

/** A sketch with one fixed point and one horizontal line, the user's own relations. */
function baseline(host: DocumentSketchHost): Promise<unknown> {
  const r = host.addEntities({
    deferred: [],
    entities: [P('pa', 0, 0), P('pb', 60, 0), L('l1', 'pa', 'pb')],
    constraints: [K('fa', { kind: 'fixed', point: { entity: 'pa', point: 'self' } }), K('h1', { kind: 'horizontal', line: 'l1' })],
  });
  if (!r.ok) throw new Error(r.error);
  return r.ticket.settled;
}

describe('automatic suggestions over the real solver', () => {
  it('a suggestion that repeats a relation the sketch has is dropped; the line it came with is kept, in one ticket', async () => {
    const ctl = setup();
    const host = new DocumentSketchHost(ctl, target());
    await baseline(host);
    await ctl.settled();

    // A line from (60,0) up to (60,30), with a vertical suggestion (true), and a horizontal suggestion on l1 that repeats h1.
    const batch: SketchBatch = {
      deferred: [],
      entities: [P('pc', 60, 30), L('l2', 'pb', 'pc')],
      constraints: [K('sv', { kind: 'vertical', line: 'l2' }), K('sh', { kind: 'horizontal', line: 'l1' })],
      suggested: ['sv', 'sh'],
    };
    const r = host.addEntities(batch);
    if (!r.ok) throw new Error(r.error);
    expect(await r.ticket.settled).toEqual({ status: 'accepted' });
    await ctl.settled();

    const constraints = host.snapshot().constraints;
    expect(host.snapshot().entities.some((e) => e.id === 'l2')).toBe(true);
    expect(constraints.some((c) => c.id === 'sv')).toBe(true);
    expect(constraints.some((c) => c.id === 'sh')).toBe(false);
    expect(host.snapshot().states.redundantConstraintIds).toEqual([]);
    expect(host.snapshot().states.conflictConstraintIds).toEqual([]);
    // One undo step takes back the line and its suggestion together.
    expect(host.undo?.().ok).toBe(true);
    await ctl.settled();
    expect(host.snapshot().entities.some((e) => e.id === 'l2')).toBe(false);
    expect(host.snapshot().constraints.some((c) => c.id === 'sv')).toBe(false);
  });

  it('a suggestion that conflicts with a relation the sketch has is dropped; the line stays and the user relation stays', async () => {
    const ctl = setup();
    const host = new DocumentSketchHost(ctl, target());
    await baseline(host);
    await ctl.settled();

    // A vertical suggestion on l1, which is horizontal by the user's own relation: a conflict.
    const r = host.addEntities({
      deferred: [],
      entities: [P('pc', 0, 30), L('l2', 'pa', 'pc')],
      constraints: [K('cv', { kind: 'vertical', line: 'l1' })],
      suggested: ['cv'],
    });
    if (!r.ok) throw new Error(r.error);
    expect(await r.ticket.settled).toEqual({ status: 'accepted' });
    await ctl.settled();

    expect(host.snapshot().entities.some((e) => e.id === 'l2')).toBe(true);
    expect(host.snapshot().constraints.some((c) => c.id === 'cv')).toBe(false);
    expect(host.snapshot().constraints.some((c) => c.id === 'h1')).toBe(true);
    expect(host.snapshot().states.conflictConstraintIds).toEqual([]);
  });

  it('a relation the user asked for that conflicts is still refused, with its reason: suggestions are not the only thing checked', async () => {
    const ctl = setup();
    const host = new DocumentSketchHost(ctl, target());
    await baseline(host);
    await ctl.settled();

    // The same conflicting relation, typed by the user (not a suggestion): refused as before.
    const r = host.addEntities({ deferred: [], entities: [], constraints: [K('uv', { kind: 'vertical', line: 'l1' })] });
    if (!r.ok) throw new Error(r.error);
    const outcome = await r.ticket.settled;
    expect(outcome.status).toBe('rejected');
    expect(host.snapshot().constraints.some((c) => c.id === 'uv')).toBe(false);
  });
});
