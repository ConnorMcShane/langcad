// Combine (P5-02): a boolean of a body with tool bodies, on the real kernel. Each volume is a hand calculation.
// The target is a centred 40 x 20 x 10 block (x -20..20, y -10..10, z 0..10): 8000 mm3.
// The tool is a 20 x 20 x 10 block at x 10..30, y -10..10: 4000 mm3, overlapping the target in x 10..20: 2000 mm3.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Regenerator } from '../src/regen';
import { FakeSolver } from '../src/testing/fake-solver';
import type { BooleanFeature, Feature, ModelDocument, PlaneRef } from '../src/schema/types';
import { RealKernel, volumeOf } from './support/real-kernel';
import type { Id } from '../src/schema/types';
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

/** A body from a rectangle on XY, extruded: one way (z 0..height), or both ways about the sketch (z -height/2..height/2). */
function bodyAt(id: string, x0: string, y0: string, w: string, h: string, height: string, symmetric = false, flip = false): Feature[] {
  const [sketch, body] = bodyFrom(id, x0, y0, w, h, height);
  if (body?.kind !== 'extrude') return [sketch!, body!];
  return [sketch!, { ...body, direction: symmetric ? { kind: 'symmetric' } : { kind: 'oneSide', flip } }];
}

/** A cylinder on XY from z 0 up, as a new body with the given id. */
function cylinderAt(id: string, cx: number, cy: number, r: number, height: string): Feature[] {
  return [
    circleSketch(`s${id}`, XY, cx, cy, r),
    { id, name: `Body ${id}`, kind: 'extrude', suppressed: false, profiles: [{ sketchId: `s${id}`, outer: [`s${id}r`], holes: [] }], direction: { kind: 'oneSide', flip: false }, extent: { kind: 'blind', distance: { expr: height } }, operation: 'newBody' },
  ];
}

/** A 40 x 20 x 10 target made of `features` (its body is 'blk'), a boolean of `op` with the given tools, and the bodies. */
function custom(features: Feature[], op: BooleanFeature['op'], tools: Id[] = ['tool']): ModelDocument {
  const boolean: BooleanFeature = { id: 'cmb', name: 'Combine 1', kind: 'boolean', suppressed: false, op, target: 'blk', tools };
  return { ...centredBlock(40, 20), features: [...features, boolean] };
}

/** An L: a 40 x 20 block 'blk' (x -20..20, y -10..10) with an arm 'arm' (x -20..-10, y 10..30) joined on its top side. */
function lBody(): Feature[] {
  const arm = bodyAt('arm', '-20 mm', '10 mm', '10 mm', '20 mm', '10 mm');
  const join: BooleanFeature = { id: 'lfuse', name: 'L', kind: 'boolean', suppressed: false, op: 'union', target: 'blk', tools: ['arm'] };
  return [...bodyAt('blk', '-20 mm', '-10 mm', '40 mm', '20 mm', '10 mm'), ...arm, join];
}

/** The target block (40 x 20, `targetHeight` high, z from the symmetric extrude), a tool, and the boolean joining them. */
function scene(tool: Feature[], op: BooleanFeature['op'], keep?: boolean, targetHeight = '10 mm', targetSymmetric = false): ModelDocument {
  const target = bodyAt('blk', '-20 mm', '-10 mm', '40 mm', '20 mm', targetHeight, targetSymmetric);
  const boolean: BooleanFeature = { id: 'cmb', name: 'Combine 1', kind: 'boolean', suppressed: false, op, target: 'blk', tools: ['tool'], ...(keep === undefined ? {} : { keepTools: keep }) };
  return { ...centredBlock(40, 20), features: [...target, ...tool, boolean] };
}

describe('combine with real-kernel contact', () => {
  it('a full face-to-face join: a 20 x 20 x 10 tool against the 40 x 20 x 10 block on its whole side makes one body of 12000 mm3', async () => {
    const run = await newRegen().regenerate(scene(bodyAt('tool', '20 mm', '-10 mm', '20 mm', '20 mm', '10 mm'), 'union'), { generation: 1 });
    expect(run.current.features.get('cmb')).toEqual({ state: 'ok' });
    expect(volumeOfBody(run, 'blk')).toBeCloseTo(12000, 3);
    expect(run.current.bodies.has('tool')).toBe(false);
  });

  it('a partial face join: the tool meets half of the side (10 x 10 mm): one body of 12000 mm3', async () => {
    const run = await newRegen().regenerate(scene(bodyAt('tool', '20 mm', '-5 mm', '20 mm', '20 mm', '10 mm'), 'union'), { generation: 1 });
    expect(run.current.features.get('cmb')).toEqual({ state: 'ok' });
    expect(volumeOfBody(run, 'blk')).toBeCloseTo(12000, 3);
  });

  it('a tool that meets the body only along an edge is refused in plain words, and nothing changes', async () => {
    const run = await newRegen().regenerate(scene(bodyAt('tool', '20 mm', '10 mm', '20 mm', '20 mm', '10 mm'), 'union'), { generation: 1 });
    expect(run.current.features.get('cmb')).toMatchObject({ state: 'error', code: 'BOOLEAN_EDGE_CONTACT' });
    expect(String((run.current.features.get('cmb') as { message?: string }).message)).toMatch(/only along an edge or at a point.*Nothing changed/);
    expect(volumeOfBody(run, 'blk')).toBeCloseTo(8000, 3);
    expect(run.current.bodies.has('tool')).toBe(true);
  });

  it('a tool inside the body: join keeps the body (16000 mm3), subtract leaves a hollow (15000), intersect gives the tool (1000)', async () => {
    const inside = () => bodyAt('tool', '-5 mm', '-5 mm', '10 mm', '10 mm', '10 mm', true);
    const join = await newRegen().regenerate(scene(inside(), 'union', undefined, '20 mm', true), { generation: 1 });
    expect(join.current.features.get('cmb')).toEqual({ state: 'ok' });
    expect(volumeOfBody(join, 'blk')).toBeCloseTo(16000, 3);
    const subtract = await newRegen().regenerate(scene(inside(), 'subtract', undefined, '20 mm', true), { generation: 1 });
    expect(subtract.current.features.get('cmb')).toEqual({ state: 'ok' });
    expect(volumeOfBody(subtract, 'blk')).toBeCloseTo(15000, 3);
    const intersect = await newRegen().regenerate(scene(inside(), 'intersect', undefined, '20 mm', true), { generation: 1 });
    expect(intersect.current.features.get('cmb')).toEqual({ state: 'ok' });
    expect(volumeOfBody(intersect, 'blk')).toBeCloseTo(1000, 3);
  });

  it('a body inside the tool: a subtract that leaves nothing is refused, and nothing changes', async () => {
    const around = bodyAt('tool', '-30 mm', '-20 mm', '60 mm', '40 mm', '30 mm', true);
    const run = await newRegen().regenerate(scene(around, 'subtract', undefined, '20 mm', true), { generation: 1 });
    expect(run.current.features.get('cmb')).toMatchObject({ state: 'error', code: 'BOOLEAN_EMPTY' });
    expect(run.current.bodies.has('blk')).toBe(true);
  });

  it('an older file with no keepTools field consumes the tool body, as before', async () => {
    const doc = overlap('union');
    const older = JSON.parse(JSON.stringify(doc.features.find((f) => f.id === 'cmb'))) as BooleanFeature;
    expect('keepTools' in older).toBe(false);
    const run = await newRegen().regenerate({ ...doc, features: doc.features.map((f) => (f.id === 'cmb' ? older : f)) }, { generation: 1 });
    expect(run.current.features.get('cmb')).toEqual({ state: 'ok' });
    expect(run.current.bodies.has('tool')).toBe(false);
  });
});

describe('combine: contact judged from the solids (the boxes only say apart)', () => {
  const refusal = (run: Awaited<ReturnType<Regenerator['regenerate']>>) => run.current.features.get('cmb') as { state: string; code?: string; message?: string };

  it('a block in the open corner of an L: join and subtract are refused by name, intersect has no volume; the L is kept', async () => {
    const tool = bodyAt('tool', '-9 mm', '11 mm', '4 mm', '3 mm', '10 mm');
    const join = await newRegen().regenerate(custom([...lBody(), ...tool], 'union'), { generation: 1 });
    expect(refusal(join)).toMatchObject({ state: 'error', code: 'BOOLEAN_NO_CONTACT' });
    expect(refusal(join).message).toMatch(/'Body tool' does not touch/);
    expect(volumeOfBody(join, 'blk')).toBeCloseTo(10000, 3);
    expect(join.current.bodies.has('tool')).toBe(true);
    const cut = await newRegen().regenerate(custom([...lBody(), ...tool], 'subtract'), { generation: 1 });
    expect(refusal(cut)).toMatchObject({ state: 'error', code: 'BOOLEAN_NO_CONTACT' });
    expect(volumeOfBody(cut, 'blk')).toBeCloseTo(10000, 3);
    const intersect = await newRegen().regenerate(custom([...lBody(), ...tool], 'intersect'), { generation: 1 });
    expect(refusal(intersect)).toMatchObject({ state: 'error', code: 'BOOLEAN_EMPTY' });
  });

  it('a block beside a cylinder, inside the cylinder box corner: join and subtract are refused; intersect has no volume', async () => {
    // The cylinder (r 3, centre 6,6) has box x 3..9, y 3..9. The block x 3..3.5, y 3..3.5 lies in that corner, outside the circle.
    const cyl = cylinderAt('blk', 6, 6, 3, '10 mm');
    const tool = bodyAt('tool', '3 mm', '3 mm', '0.5 mm', '0.5 mm', '10 mm');
    const join = await newRegen().regenerate(custom([...cyl, ...tool], 'union'), { generation: 1 });
    expect(refusal(join)).toMatchObject({ state: 'error', code: 'BOOLEAN_NO_CONTACT' });
    expect(volumeOfBody(join, 'blk')).toBeCloseTo(Math.PI * 9 * 10, 1);
    const cut = await newRegen().regenerate(custom([...cyl, ...tool], 'subtract'), { generation: 1 });
    expect(refusal(cut)).toMatchObject({ state: 'error', code: 'BOOLEAN_NO_CONTACT' });
    const intersect = await newRegen().regenerate(custom([...cyl, ...tool], 'intersect'), { generation: 1 });
    expect(refusal(intersect)).toMatchObject({ state: 'error', code: 'BOOLEAN_EMPTY' });
  });

  it('contact at a point: a block touching the block only at one corner point is refused in plain words, for join and subtract', async () => {
    // The tool lies below the block (z -10..0) and its corner (20, 10) touches the block's corner: three axes have no overlap.
    const tool = bodyAt('tool', '20 mm', '10 mm', '10 mm', '10 mm', '10 mm', false, true);
    for (const op of ['union', 'subtract'] as const) {
      const run = await newRegen().regenerate(custom([...bodyAt('blk', '-20 mm', '-10 mm', '40 mm', '20 mm', '10 mm'), ...tool], op), { generation: 1 });
      expect(refusal(run)).toMatchObject({ state: 'error', code: 'BOOLEAN_EDGE_CONTACT' });
      expect(refusal(run).message).toMatch(/only along an edge or at a point/);
      expect(volumeOfBody(run, 'blk')).toBeCloseTo(8000, 3);
    }
  });

  it('an edge shared by diagonal blocks whose boxes overlap, because the main body is an L: join and subtract are refused', async () => {
    // The tool (x 20..30, y 10..20) meets the L only along the vertical edge at (20, 10). The L's box reaches y 30 and x 20.
    const tool = bodyAt('tool', '20 mm', '10 mm', '10 mm', '10 mm', '10 mm');
    const join = await newRegen().regenerate(custom([...lBody(), ...tool], 'union'), { generation: 1 });
    expect(refusal(join)).toMatchObject({ state: 'error', code: 'BOOLEAN_NO_CONTACT' });
    expect(volumeOfBody(join, 'blk')).toBeCloseTo(10000, 3);
    const cut = await newRegen().regenerate(custom([...lBody(), ...tool], 'subtract'), { generation: 1 });
    expect(refusal(cut)).toMatchObject({ state: 'error', code: 'BOOLEAN_NO_CONTACT' });
  });

  it('a body that already has two solids (a subtract that splits the block): a join touching one solid is accepted, one touching none is refused', async () => {
    const split: BooleanFeature = { id: 'split', name: 'Split', kind: 'boolean', suppressed: false, op: 'subtract', target: 'blk', tools: ['slab'] };
    const base = [...bodyAt('blk', '-20 mm', '-10 mm', '40 mm', '20 mm', '10 mm'), ...bodyAt('slab', '-5 mm', '-20 mm', '10 mm', '40 mm', '10 mm'), split];
    // The left piece runs x -20..-5: a tool at x -30..-20 touches its face.
    const touching = await newRegen().regenerate(custom([...base, ...bodyAt('tool', '-30 mm', '-10 mm', '10 mm', '20 mm', '10 mm')], 'union'), { generation: 1 });
    expect(touching.current.features.get('split')).toEqual({ state: 'ok' });
    expect(touching.current.features.get('cmb')).toEqual({ state: 'ok' });
    expect(volumeOfBody(touching, 'blk')).toBeCloseTo(8000, 3);
    expect(touching.current.bodies.get('blk')?.solids).toBe(2);
    const apart = await newRegen().regenerate(custom([...base, ...bodyAt('tool', '30 mm', '-10 mm', '10 mm', '20 mm', '10 mm')], 'union'), { generation: 1 });
    expect(refusal(apart)).toMatchObject({ state: 'error', code: 'BOOLEAN_NO_CONTACT' });
  });

  it('several tools: each is judged, and the one that does not touch is named', async () => {
    const tools = [...bodyAt('tool', '20 mm', '-10 mm', '20 mm', '20 mm', '10 mm'), ...bodyAt('far', '50 mm', '-10 mm', '10 mm', '20 mm', '10 mm')];
    const run = await newRegen().regenerate(custom([...bodyAt('blk', '-20 mm', '-10 mm', '40 mm', '20 mm', '10 mm'), ...tools], 'union', ['tool', 'far']), { generation: 1 });
    expect(refusal(run)).toMatchObject({ state: 'error', code: 'BOOLEAN_NO_CONTACT' });
    expect(refusal(run).message).toMatch(/'Body far' does not touch/);
  });
});
