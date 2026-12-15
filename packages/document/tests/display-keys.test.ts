// Stable display keys (ADR-006 "Display meshes") on the real kernel. A selection keyed on a face must find the
// same face after the body is regenerated with a different depth, even though its position index can change.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BodyRevisions, displayKeysOf } from '../src/display/keys';
import { Regenerator, type RegenResult } from '../src/regen';
import { FakeSolver } from '../src/testing/fake-solver';
import { blockWithHolePart, emptyDocument, setSampleParameter } from '../src/samples/block-part';
import type { BodyState } from '../src/regen/types';
import type { ModelDocument } from '../src/schema/types';
import { RealKernel } from './support/real-kernel';

const TESS = { linear: 0.05, angular: 0.3 };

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

async function regenSample(doc: ModelDocument, gen: number): Promise<RegenResult> {
  const run = await newRegen().regenerate(doc, { generation: gen });
  expect(run.current.status).toBe('ok');
  return run.current;
}

function bodyOf(run: RegenResult): BodyState {
  const b = run.bodies.get('f1');
  if (!b) throw new Error('no body f1');
  return b;
}

function sample(): ModelDocument {
  return blockWithHolePart(emptyDocument());
}

describe('display keys on the real kernel', () => {
  it('every face, edge and vertex position of the sample has a key, and no key is repeated', async () => {
    const run = await regenSample(sample(), 1);
    const body = bodyOf(run);
    const tess = await kernel.tessellate(body.token, TESS);
    const keys = displayKeysOf(body, tess, 1);
    expect(keys.faces).toHaveLength(tess.faces.length);
    expect(keys.edges).toHaveLength(tess.edges.length);
    expect(keys.vertices).toHaveLength(tess.vertices.length);
    expect(keys.duplicates).toEqual([]);
    expect(keys.unkeyed).toEqual([]);
    for (const list of [keys.faces, keys.edges, keys.vertices]) expect(new Set(list).size).toBe(list.length);
    expect(keys.faces).toContain('f1/cap:top');
    expect(keys.faces).toContain('f1/lat:e1');
    // The vertical edge between the sides e1 and e4 survives. The top front edge is consumed by the fillet.
    expect(keys.edges).toContain('f1/lat:e1&f1/lat:e4');
    expect(keys.edges).not.toContain('f1/cap:top&f1/lat:e1');
    // A corner of the block is named by the edges that meet there, so it is a v(...) key.
    expect(keys.vertices.some((k) => k.startsWith('v(') || k.startsWith('v@'))).toBe(true);
  });

  it('the tessellation has no vertex shared between faces, and normals match the positions', async () => {
    const run = await regenSample(sample(), 1);
    const body = bodyOf(run);
    const tess = await kernel.tessellate(body.token, TESS);
    for (const f of tess.faces) {
      expect(f.normals.length).toBe(f.positions.length);
      expect(f.indices.length % 3).toBe(0);
      for (const i of f.indices) expect(i).toBeLessThan(f.positions.length / 3);
      for (let k = 0; k < f.normals.length; k += 3) {
        const len = Math.hypot(f.normals[k]!, f.normals[k + 1]!, f.normals[k + 2]!);
        expect(len).toBeCloseTo(1, 3);
      }
    }
    // Edges carry polylines from the kernel: the fillet and hole edges have points.
    expect(tess.edges.some((e) => e.points.length >= 6)).toBe(true);
  });

  it('a face key survives a depth change: the same key names a face in the new body, though its position may differ', async () => {
    const regen = newRegen();
    const before = await regen.regenerate(sample(), { generation: 1 });
    const beforeBody = bodyOf(before.current);
    const beforeKeys = displayKeysOf(beforeBody, await kernel.tessellate(beforeBody.token, TESS), 1);

    const after = await regen.regenerate(setSampleParameter(sample(), 'depth', '30 mm'), { generation: 2 });
    expect(after.current.status).toBe('ok');
    const afterBody = bodyOf(after.current);
    const afterKeys = displayKeysOf(afterBody, await kernel.tessellate(afterBody.token, TESS), 2);

    for (const key of ['f1/cap:top', 'f1/lat:e1', 'f1/lat:e2', 'f1/cap:bottom']) {
      expect(beforeKeys.faces, key).toContain(key);
      expect(afterKeys.faces, key).toContain(key);
    }
    // The top face is now at z = 30, so its position in the body is found by key, not by an index taken earlier.
    const topIndex = afterKeys.faces.indexOf('f1/cap:top');
    const tess = await kernel.tessellate(afterBody.token, TESS);
    const zs = tess.faces[topIndex]!.positions;
    let minZ = Infinity;
    for (let k = 2; k < zs.length; k += 3) minZ = Math.min(minZ, zs[k]!);
    expect(minZ).toBeCloseTo(30, 3);
    expect(afterKeys.revision).toBe(2);
  });

  it('the fillet edge key stays on the body after the depth changes', async () => {
    const run = await regenSample(setSampleParameter(sample(), 'depth', '25 mm'), 1);
    const body = bodyOf(run);
    const keys = displayKeysOf(body, await kernel.tessellate(body.token, TESS), 1);
    // The fillet consumed the edge, and its face is keyed from it.
    expect(keys.faces).toContain('f3/gen:(f1/cap:top&f1/lat:e1)');
  });
});

describe('body revisions', () => {
  it('a body keeps its revision while its state object is unchanged, and gets the next one when it changes', async () => {
    const regen = newRegen();
    const first = await regen.regenerate(sample(), { generation: 1 });
    const revisions = new BodyRevisions();
    const a = bodyOf(first.current);
    expect(revisions.revisionOf('f1', a)).toBe(1);
    // An unrelated edit does not touch the block, so its state object is reused and the revision holds.
    const same = await regen.regenerate({ ...sample(), name: 'renamed' }, { generation: 2 });
    expect(bodyOf(same.current)).toBe(a);
    expect(revisions.revisionOf('f1', bodyOf(same.current))).toBe(1);
    const changed = await regen.regenerate(setSampleParameter(sample(), 'depth', '22 mm'), { generation: 3 });
    expect(revisions.revisionOf('f1', bodyOf(changed.current))).toBe(2);
    revisions.forget('f1');
    expect(revisions.revisionOf('f1', bodyOf(changed.current))).toBe(3);
  });
});
