// Combine (P5-02): a boolean of a body with tool bodies, on the real kernel. Each volume is a hand calculation.
// The target is a centred 40 x 20 x 10 block (x -20..20, y -10..10, z 0..10): 8000 mm3.
// The tool is a 20 x 20 x 10 block at x 10..30, y -10..10: 4000 mm3, overlapping the target in x 10..20: 2000 mm3.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Regenerator } from '../src/regen';
import { FakeSolver } from '../src/testing/fake-solver';
import type { BooleanFeature, Feature, ModelDocument, PlaneRef } from '../src/schema/types';
import { RealKernel, volumeOf } from './support/real-kernel';
import { centredBlock, circleSketch, rectangleFrom } from './support/mechanical-docs';

const XY: PlaneRef = { kind: 'origin', plane: 'XY' };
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
  const regen = new Regenerator({ kernel, solver: new FakeSolver() });
  regens.push(regen);
  return regen;
}

/** A body from a rectangle on the XY plane, extruded `height` up, as a new body with the given id. */
function bodyFrom(id: string, x0: string, y0: string, w: string, h: string, height: string): Feature[] {
  return [
    rectangleFrom(`s${id}`, XY, x0, y0, w, h),
    {
      id,
      name: `Body ${id}`,
      kind: 'extrude',
      suppressed: false,
      profiles: [{ sketchId: `s${id}`, outer: ['l0', 'l1', 'l2', 'l3'], holes: [] }],
      direction: { kind: 'oneSide', flip: false },
      extent: { kind: 'blind', distance: { expr: height } },
      operation: 'newBody',
    },
  ];
}

function docWithTool(x0: string, w: string, height = '10 mm', keep?: boolean, op: BooleanFeature['op'] = 'union'): ModelDocument {
  const base = centredBlock(40, 20);
  const boolean: BooleanFeature = { id: 'cmb', name: 'Combine 1', kind: 'boolean', suppressed: false, op, target: 'blk', tools: ['tool'], ...(keep === undefined ? {} : { keepTools: keep }) };
  return { ...base, features: [...base.features, ...bodyFrom('tool', x0, '-10 mm', w, '20 mm', height), boolean] };
}

const overlap = (op: BooleanFeature['op'], keep?: boolean) => docWithTool('10 mm', '20 mm', '10 mm', keep, op);

function volumeOfBody(run: Awaited<ReturnType<Regenerator['regenerate']>>, id: string): number {
  const b = run.current.bodies.get(id);
  if (!b) throw new Error(`no body ${id}`);
  return volumeOf(kernel, b.token);
}

describe('combine: join, subtract and intersect of two overlapping blocks', () => {
  it('join: 8000 + 4000 - 2000 = 10000 mm3, and the tool is consumed', async () => {
    const run = await newRegen().regenerate(overlap('union'), { generation: 1 });
    expect(run.current.features.get('cmb')).toEqual({ state: 'ok' });
    expect(volumeOfBody(run, 'blk')).toBeCloseTo(10000, 3);
    expect(run.current.bodies.has('tool')).toBe(false);
  });

  it('subtract: 8000 - 2000 = 6000 mm3', async () => {
    const run = await newRegen().regenerate(overlap('subtract'), { generation: 1 });
    expect(run.current.features.get('cmb')).toEqual({ state: 'ok' });
    expect(volumeOfBody(run, 'blk')).toBeCloseTo(6000, 3);
  });

  it('intersect: the shared 10 x 20 x 10 = 2000 mm3', async () => {
    const run = await newRegen().regenerate(overlap('intersect'), { generation: 1 });
    expect(run.current.features.get('cmb')).toEqual({ state: 'ok' });
    expect(volumeOfBody(run, 'blk')).toBeCloseTo(2000, 3);
  });
});

describe('combine: the tool body is kept, or consumed', () => {
  it('kept: the tool stays a body of its own, 4000 mm3, and the subtract leaves 6000 mm3', async () => {
    const run = await newRegen().regenerate(overlap('subtract', true), { generation: 1 });
    expect(run.current.features.get('cmb')).toEqual({ state: 'ok' });
    expect(volumeOfBody(run, 'blk')).toBeCloseTo(6000, 3);
    expect(volumeOfBody(run, 'tool')).toBeCloseTo(4000, 3);
  });

  it('a cylinder as the tool, kept: 8000 - pi x 3^2 x 10 = 7717.26 mm3 for the block, and the cylinder stays at 282.74 mm3', async () => {
    const base = centredBlock(40, 20);
    const cylinder: Feature[] = [
      circleSketch('scyl', XY, 0, 0, 3),
      { id: 'tool', name: 'Cylinder', kind: 'extrude', suppressed: false, profiles: [{ sketchId: 'scyl', outer: ['scylr'], holes: [] }], direction: { kind: 'oneSide', flip: false }, extent: { kind: 'blind', distance: { expr: '10 mm' } }, operation: 'newBody' },
    ];
    const boolean: BooleanFeature = { id: 'cmb', name: 'Combine 1', kind: 'boolean', suppressed: false, op: 'subtract', target: 'blk', tools: ['tool'], keepTools: true };
    const run = await newRegen().regenerate({ ...base, features: [...base.features, ...cylinder, boolean] }, { generation: 1 });
    expect(run.current.features.get('cmb')).toEqual({ state: 'ok' });
    expect(volumeOfBody(run, 'blk')).toBeCloseTo(8000 - Math.PI * 9 * 10, 2);
    expect(volumeOfBody(run, 'tool')).toBeCloseTo(Math.PI * 9 * 10, 2);
  });

  it('a cylinder as the tool, not kept: the block loses the same volume and the cylinder is consumed', async () => {
    const base = centredBlock(40, 20);
    const cylinder: Feature[] = [
      circleSketch('scyl', XY, 0, 0, 3),
      { id: 'tool', name: 'Cylinder', kind: 'extrude', suppressed: false, profiles: [{ sketchId: 'scyl', outer: ['scylr'], holes: [] }], direction: { kind: 'oneSide', flip: false }, extent: { kind: 'blind', distance: { expr: '10 mm' } }, operation: 'newBody' },
    ];
    const boolean: BooleanFeature = { id: 'cmb', name: 'Combine 1', kind: 'boolean', suppressed: false, op: 'subtract', target: 'blk', tools: ['tool'] };
    const run = await newRegen().regenerate({ ...base, features: [...base.features, ...cylinder, boolean] }, { generation: 1 });
    expect(volumeOfBody(run, 'blk')).toBeCloseTo(8000 - Math.PI * 9 * 10, 2);
    expect(run.current.bodies.has('tool')).toBe(false);
  });
});

describe('combine: refusals in plain words', () => {
  it('a tool that does not touch the body changes nothing: the feature says so', async () => {
    const run = await newRegen().regenerate(docWithTool('30 mm', '20 mm', '10 mm', undefined, 'union'), { generation: 1 });
    expect(run.current.features.get('cmb')).toMatchObject({ state: 'error', code: 'BOOLEAN_NO_CONTACT' });
    expect(run.current.features.get('cmb')).toMatchObject({ message: expect.stringMatching(/Nothing changed/) });
  });

  it('a subtract that leaves nothing says so: the tool covers the whole block', async () => {
    const run = await newRegen().regenerate(docWithTool('-30 mm', '60 mm', '20 mm', undefined, 'subtract'), { generation: 1 });
    expect(run.current.features.get('cmb')).toMatchObject({ state: 'error', code: 'BOOLEAN_EMPTY' });
    expect(run.current.features.get('cmb')).toMatchObject({ message: 'Subtracting the tool body leaves nothing: the body would be empty. Nothing changed.' });
  });

  it('an intersect of bodies that share no volume is refused as empty', async () => {
    const run = await newRegen().regenerate(docWithTool('30 mm', '20 mm', '10 mm', undefined, 'intersect'), { generation: 1 });
    expect(run.current.features.get('cmb')).toMatchObject({ state: 'error' });
  });
});
