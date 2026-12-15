// The sample part (block with hole and fillet) regenerated on the real kernel, through the document's own
// commands. Volumes and bounds are analytic, so a wrong boolean, fillet or through-all distance fails here.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Regenerator, type RegenResult } from '../src/regen';
import { FakeSolver } from '../src/testing/fake-solver';
import { blockWithHolePart, emptyDocument, setSampleParameter } from '../src/samples/block-part';
import { DocumentStore } from '../src/store/document-store';
import { topoRefTo } from '../src/provenance/provenance';
import type { ModelDocument } from '../src/schema/types';
import { RealKernel, volumeOf } from './support/real-kernel';

const PI = Math.PI;
/** Block 40 x 20 x depth, minus the hole (r 5, depth) and the 2 mm fillet on one 40 mm edge. */
const FILLET_REMOVED = (1 - PI / 4) * 4 * 40;

let kernel: RealKernel;
const regens: Regenerator[] = [];

beforeAll(async () => {
  kernel = await RealKernel.create();
});

afterAll(async () => {
  for (const r of regens) await r.dispose();
  await kernel.dispose();
});

function newRegen(): Regenerator {
  const r = new Regenerator({ kernel, solver: new FakeSolver() });
  regens.push(r);
  return r;
}

function sample(): ModelDocument {
  return blockWithHolePart(emptyDocument());
}

function withDepth(doc: ModelDocument, expr: string): ModelDocument {
  return setSampleParameter(doc, 'depth', expr);
}

function bodyOf(run: RegenResult) {
  const b = run.bodies.get('f1');
  if (!b) throw new Error('no body f1');
  return b;
}

describe('sample part on the real kernel', () => {
  it('regenerates with every feature ok, and the body has the analytic volume of the block less hole and fillet', async () => {
    const run = await newRegen().regenerate(sample(), { generation: 1 });
    expect(run.current.status).toBe('ok');
    for (const id of ['f1', 'r1', 's2', 'f2', 'f3']) {
      expect(run.current.features.get(id), id).toEqual({ state: 'ok' });
    }
    const expected = 40 * 20 * 20 - PI * 25 * 20 - FILLET_REMOVED;
    expect(volumeOf(kernel, bodyOf(run.current).token)).toBeCloseTo(expected, 0);
  });

  it('the bounds are the block, and the hole does not change them', async () => {
    const run = await newRegen().regenerate(sample(), { generation: 1 });
    const bb = bodyOf(run.current).bounds;
    for (const v of bb.min) expect(v).toBeCloseTo(0, 6);
    expect(bb.max[0]).toBeCloseTo(40, 6);
    expect(bb.max[1]).toBeCloseTo(20, 6);
    expect(bb.max[2]).toBeCloseTo(20, 6);
  });

  it('changing depth changes the bounds and the volume, and the hole follows the top face', async () => {
    const regen = newRegen();
    await regen.regenerate(sample(), { generation: 1 });
    const deeper = await regen.regenerate(withDepth(sample(), '30 mm'), { generation: 2 });
    expect(deeper.current.status).toBe('ok');
    expect(bodyOf(deeper.current).bounds.max[2]).toBeCloseTo(30, 6);
    // The reference plane is at depth, so the hole still starts at the top and goes through the full block.
    const expected = 40 * 20 * 30 - PI * 25 * 30 - FILLET_REMOVED;
    expect(volumeOf(kernel, bodyOf(deeper.current).token)).toBeCloseTo(expected, 0);
  });

  it('the fillet edge reference stored in the sample matches the real top front edge of the block made before the hole and fillet', async () => {
    // The block alone, so that the top front edge still exists to be measured.
    const d = sample();
    const block = { ...d, features: d.features.filter((f) => f.id === 's1' || f.id === 'p_depth' || f.id === 'f1') };
    const run = await newRegen().regenerate(block, { generation: 1 });
    const body = bodyOf(run.current);
    const item = body.tracked.items.find((i) => i.kind === 'edge' && i.key === 'f1/cap:top&f1/lat:e1');
    expect(item).toBeDefined();
    const measured = topoRefTo(body.tracked, 'edge', item!.index);
    const stored = (d.features.find((f) => f.id === 'f3') as Extract<ModelDocument['features'][number], { kind: 'fillet' }>).edges[0]!;
    expect(measured!.featureId).toBe(stored.featureId);
    expect(measured!.key).toBe(stored.key);
    expect(measured!.fingerprint.geom).toBe(stored.fingerprint.geom);
    expect(measured!.fingerprint.length).toBeCloseTo(stored.fingerprint.length ?? Number.NaN, 6);
    for (let k = 0; k < 3; k++) expect(measured!.fingerprint.centroid[k]).toBeCloseTo(stored.fingerprint.centroid[k] ?? Number.NaN, 6);
  });

  it('through the store: a sample applied as one step, then a depth change, then undo and redo restore each state', async () => {
    const store = new DocumentStore({ kernel, solver: new FakeSolver(), document: emptyDocument() });
    await store.apply('Sample part', 'user', (d) => blockWithHolePart(d));
    expect(store.result?.current.status).toBe('ok');
    const first = volumeOf(kernel, bodyOf(store.result!.current).token);
    await store.apply('Set depth', 'user', (d) => setSampleParameter(d, 'depth', '30 mm'));
    expect(bodyOf(store.result!.current).bounds.max[2]).toBeCloseTo(30, 6);
    await store.undo();
    expect(bodyOf(store.result!.current).bounds.max[2]).toBeCloseTo(20, 6);
    expect(volumeOf(kernel, bodyOf(store.result!.current).token)).toBeCloseTo(first, 6);
    await store.redo();
    expect(bodyOf(store.result!.current).bounds.max[2]).toBeCloseTo(30, 6);
    // Three steps back: the depth change, then the sample itself. The empty document has no bodies.
    await store.undo();
    await store.undo();
    await store.undo();
    expect(store.document.features).toHaveLength(0);
    expect(store.result?.current.bodies.size).toBe(0);
    expect(store.canUndo).toBe(false);
    await store.dispose();
  });
});
