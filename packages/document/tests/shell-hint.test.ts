// A shell on an open face that a fillet touches fails in the kernel for every thickness tried. The feature must say
// so, with the order that works, and not blame the thickness. A shell that no fillet touches is not affected.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Regenerator } from '../src/regen';
import { SHELL_AFTER_FILLET_HINT } from '../src/regen/edge-steps';
import { FakeSolver } from '../src/testing/fake-solver';
import { addFeature } from '../src/edit/commands';
import { emptyDocument, type ModelDocument, type ShellFeature, type TopoRef } from '@cad/language';
import { blockWithHolePart } from '../src/samples/block-part';
import { RealKernel } from './support/real-kernel';

let kernel: RealKernel;
let regen: Regenerator;

beforeAll(async () => {
  kernel = await RealKernel.create();
  regen = new Regenerator({ kernel, solver: new FakeSolver() });
});

afterAll(async () => {
  await regen.dispose();
  await kernel.dispose();
});

function topFace(): TopoRef {
  return {
    featureId: 'f1',
    type: 'face',
    key: 'f1/cap:top',
    fingerprint: { type: 'face', geom: 'plane', area: 720, centroid: [20, 10, 20], axis: [0, 0, 1] },
    cardinality: 'one',
  };
}

function shellTop(): ShellFeature {
  return {
    id: 'f4',
    name: 'Shell',
    kind: 'shell',
    suppressed: false,
    target: 'f1',
    openFaces: [topFace()],
    thickness: { expr: '1 mm' },
    direction: 'inward',
  };
}

describe('shell hint', () => {
  it('a shell with a fillet on the open face is an error that names the blend and the order that works', async () => {
    const doc: ModelDocument = addFeature(blockWithHolePart(emptyDocument()), shellTop());
    const run = await regen.regenerate(doc, { generation: 1 });
    const state = run.current.features.get('f4');
    expect(state).toMatchObject({ state: 'error', code: 'KERNEL_FAILED', kernelCode: 'FAILED_OPERATION' });
    if (state?.state !== 'error') throw new Error('expected an error state');
    expect(state.likelyCause).toBe(SHELL_AFTER_FILLET_HINT);
    expect(state.likelyCause).toContain('Shell first, then fillet the rim');
    // The message is the kernel's, unchanged: the explanation is the cause, not a rewritten message.
    expect(state.message).toContain('shell');
  });

  it('the same shell on a block with no fillet is not given the blend hint', async () => {
    const base = blockWithHolePart(emptyDocument());
    const noFillet: ModelDocument = { ...base, features: base.features.filter((f) => f.id !== 'f3') };
    const run = await regen.regenerate(addFeature(noFillet, shellTop()), { generation: 2 });
    const state = run.current.features.get('f4');
    expect(state).toEqual({ state: 'ok' });
  });
});
