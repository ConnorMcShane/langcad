// P7-01 delete part and extrude up to a plane, on the real kernel. Hand values: a 60 x 60 x 10 block is 36000 mm3; a 10 x 10 square
// extruded 10 mm is 1000 mm3; up to a plane 10 mm up with an offset of -2 mm, the extrusion is 10 x 10 x 8 = 800 mm3.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Regenerator, type RegenRun } from '../src/regen';
import { FakeSolver } from '../src/testing/fake-solver';
import type { ExtrudeFeature, Feature, ModelDocument, PlaneRef, TopoRef } from '../src/schema/types';
import { RealKernel, volumeOf } from './support/real-kernel';
import { centredBlock, rectangleFrom, topPlane } from './support/mechanical-docs';

let kernel: RealKernel;
const regens: Regenerator[] = [];

beforeAll(async () => {
  kernel = await RealKernel.create();
});

afterAll(async () => {
  for (const r of regens) await r.dispose();
  await kernel.dispose();
});

const XY: PlaneRef = { kind: 'origin', plane: 'XY' };
const TOP: PlaneRef = { kind: 'referencePlane', featureId: 'rp' };

function newRegen(): Regenerator {
  const regen = new Regenerator({ kernel, solver: new FakeSolver() });
  regens.push(regen);
  return regen;
}

async function regen(doc: ModelDocument): Promise<RegenRun> {
  return newRegen().regenerate(doc, { generation: 1 });
}

function vol(run: RegenRun, bodyId: string): number {
  const b = run.current.bodies.get(bodyId);
  if (!b) throw new Error(`no body ${bodyId} in the current run`);
  return volumeOf(kernel, b.token);
}

/** The block `blk` (60 x 60 x 10) and a second block `blk2` 100 mm away on the X axis (60 x 60 x 10). */
function twoBlocks(extra: Feature[]): ModelDocument {
  const base = centredBlock(60, 60);
  const second: Feature[] = [
    rectangleFrom('sb2', XY, '100 mm', '-30 mm', '60 mm', '60 mm'),
    { id: 'blk2', name: 'Second block', kind: 'extrude', suppressed: false, profiles: [{ sketchId: 'sb2', outer: ['l0', 'l1', 'l2', 'l3'], holes: [] }], direction: { kind: 'oneSide', flip: false }, extent: { kind: 'blind', distance: { expr: '10 mm' } }, operation: 'newBody' },
  ];
  return { ...base, features: [...base.features, ...second, ...extra] };
}

const del = (id: string, bodies: string[], suppressed = false): Feature => ({ id, name: 'Delete part 1', kind: 'deleteBody', suppressed, bodies });
const join: Feature = { id: 'j', name: 'Join 1', kind: 'boolean', suppressed: false, op: 'union', target: 'blk', tools: ['blk2'] };

describe('P7-01 delete part: on the real kernel', () => {
  it('a delete part removes the body from the model; the other body stays at its volume', async () => {
    const run = await regen(twoBlocks([del('del', ['blk2'])]));
    expect(run.current.features.get('del')).toEqual({ state: 'ok' });
    expect(run.current.bodies.has('blk2')).toBe(false);
    expect(vol(run, 'blk')).toBeCloseTo(36000, 0);
  });

  it('a later step that needs the deleted body is refused in words, and names the delete', async () => {
    const run = await regen(twoBlocks([del('del', ['blk2']), join]));
    expect(run.current.features.get('j')).toMatchObject({ state: 'error', code: 'BODY_DELETED' });
    const state = run.current.features.get('j') as { message: string };
    expect(state.message).toContain('Second block');
    expect(state.message).toContain('"Delete part 1" deleted it earlier in the tree');
  });

  it('suppressing the delete brings the body back: the later join is then refused for no contact, not for the delete', async () => {
    const run = await regen(twoBlocks([del('del', ['blk2'], true), join]));
    expect(run.current.features.get('del')).toEqual({ state: 'suppressed' });
    expect(run.current.bodies.has('blk2')).toBe(true);
    expect(run.current.features.get('j')).toMatchObject({ state: 'error', code: 'BOOLEAN_NO_CONTACT' });
  });

  it('a delete part of a body that is not in the model is refused, and nothing is deleted', async () => {
    const run = await regen(twoBlocks([del('del', ['nope'])]));
    expect(run.current.features.get('del')).toMatchObject({ state: 'error', code: 'DELETE_NO_BODY' });
    expect(vol(run, 'blk')).toBeCloseTo(36000, 0);
  });
});

describe('P7-01 extrude up to a plane: on the real kernel', () => {
  const square = (): Feature => rectangleFrom('sq', XY, '2 mm', '3 mm', '10 mm', '10 mm');

  function up(id: string, plane: PlaneRef, offset?: string, operation: 'newBody' | 'join' = 'newBody'): ExtrudeFeature {
    return {
      id,
      name: `Up ${id}`,
      kind: 'extrude',
      suppressed: false,
      profiles: [{ sketchId: 'sq', outer: ['l0', 'l1', 'l2', 'l3'], holes: [] }],
      direction: { kind: 'oneSide', flip: false },
      extent: { kind: 'toPlane', plane, ...(offset ? { offset: { expr: offset } } : {}) },
      operation,
      ...(operation === 'join' ? { target: 'blk' } : {}),
    };
  }

  it('to an offset plane 10 mm up gives a 10 x 10 x 10 prism: 1000 mm3', async () => {
    const run = await regen({ ...centredBlock(60, 60), features: [...centredBlock(60, 60).features, square(), topPlane(), up('ext', TOP)] });
    expect(run.current.features.get('ext')).toEqual({ state: 'ok' });
    expect(vol(run, 'ext')).toBeCloseTo(1000, 0);
  });

  it('with an offset of -2 mm it stops 2 mm short of the plane: 800 mm3', async () => {
    const run = await regen({ ...centredBlock(60, 60), features: [...centredBlock(60, 60).features, square(), topPlane(), up('ext', TOP, '-2 mm')] });
    expect(run.current.features.get('ext')).toEqual({ state: 'ok' });
    expect(vol(run, 'ext')).toBeCloseTo(800, 0);
  });

  it('to a flat face of a body, the same field: the top of the block at z = 10 gives 1000 mm3', async () => {
    const face: TopoRef = { featureId: 'blk', type: 'face', key: 'blk/cap:top', fingerprint: { type: 'face', geom: 'plane', area: 3600, centroid: [0, 0, 10], axis: [0, 0, 1] }, cardinality: 'one' };
    const run = await regen({ ...centredBlock(60, 60), features: [...centredBlock(60, 60).features, square(), up('ext', { kind: 'face', target: 'blk', face })] });
    expect(run.current.features.get('ext')).toEqual({ state: 'ok' });
    expect(vol(run, 'ext')).toBeCloseTo(1000, 0);
  });

  it('to a plane at an angle is refused in words: not parallel to the sketch', async () => {
    const angled: Feature = { id: 'ang', name: 'Angled plane', kind: 'referencePlane', suppressed: false, spec: { method: 'angle', base: XY, axis: { kind: 'originAxis', axis: 'X' }, angle: { expr: '45 deg' } } };
    const run = await regen({ ...centredBlock(60, 60), features: [...centredBlock(60, 60).features, square(), angled, up('ext', { kind: 'referencePlane', featureId: 'ang' })] });
    expect(run.current.features.get('ext')).toMatchObject({ state: 'error', code: 'PLANE_NOT_PARALLEL' });
    expect((run.current.features.get('ext') as { message: string }).message).toContain('not parallel to the sketch');
  });

  it('to a plane behind the sketch is refused in words', async () => {
    const below: Feature = { id: 'low', name: 'Low plane', kind: 'referencePlane', suppressed: false, spec: { method: 'offset', base: XY, distance: { expr: '-5 mm' } } };
    const run = await regen({ ...centredBlock(60, 60), features: [...centredBlock(60, 60).features, square(), below, up('ext', { kind: 'referencePlane', featureId: 'low' })] });
    expect(run.current.features.get('ext')).toMatchObject({ state: 'error', code: 'PLANE_BEHIND' });
  });

  it('a pattern cannot repeat an extrude that ends on a plane: refused in words', async () => {
    const pattern: Feature = {
      id: 'pat',
      name: 'Pattern 1',
      kind: 'pattern',
      suppressed: false,
      seedFeatureIds: ['ext'],
      target: 'blk',
      spec: { type: 'linear', axis: { kind: 'originAxis', axis: 'X' }, count: { expr: '3' }, spacing: { expr: '20 mm' } },
    };
    const run = await regen({ ...centredBlock(60, 60), features: [...centredBlock(60, 60).features, square(), topPlane(), up('ext', TOP, undefined, 'join'), pattern] });
    expect(run.current.features.get('ext')).toEqual({ state: 'ok' });
    expect(run.current.features.get('pat')).toMatchObject({ state: 'error', code: 'PATTERN_SEED_EXTENT' });
  });
});
