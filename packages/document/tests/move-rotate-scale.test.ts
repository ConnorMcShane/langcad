// P8-01: the move, rotate and scale steps (ADR-015), regenerated on the real kernel (occt-wasm, in Node). Every expected value is a
// hand calculation. The base is the sample block f2: 40 x 20 x 10 mm, corner at the origin, volume 8000 mm^3, 6 faces, 12 edges.
// Body f5 is 30 x 15 x 12 mm, volume 5400 mm^3, at the origin too.
// Scale is uniform about the model origin: a factor k multiplies lengths by k and volume by k cubed (a factor of 2 gives 8x).
import { modelMeaning } from '../src/testing/same-model';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Regenerator, type RegenResult } from '../src/regen';
import { FakeKernel } from '../src/testing/fake-kernel';
import { FakeSolver } from '../src/testing/fake-solver';
import { edgeRef, sampleDocument } from '../src/testing/fixtures';
import { parseProject, serializeProject } from '../src/persistence/envelope';
import type { AxisRef, Feature, ModelDocument, MoveFeature, RotateFeature, ScaleFeature } from '../src/schema/types';
import { RealKernel } from './support/real-kernel';

const STAMP = '2026-12-18T00:00:00.000Z';
const Z: AxisRef = { kind: 'originAxis', axis: 'Z' };
const X: AxisRef = { kind: 'originAxis', axis: 'X' };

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

async function regenerate(doc: ModelDocument): Promise<RegenResult> {
  const regen = newRegen();
  return (await regen.regenerate(doc, { generation: 1 })).current;
}

/** The sample part (f2 and f5, no fillet and no chamfer) with extra features after it. */
function withSteps(...extra: Feature[]): ModelDocument {
  const base = sampleDocument({ fillet: false, chamfer: false });
  return { ...base, features: [...base.features, ...extra] };
}

function move(n: number, target: string, x: string, y: string, z: string, copy = false): MoveFeature {
  return { id: `p${n}`, name: `Move ${n}`, kind: 'move', suppressed: false, target, offset: { x: { expr: x }, y: { expr: y }, z: { expr: z } }, copy };
}

function rotate(n: number, target: string, axis: AxisRef, angle: string, copy = false): RotateFeature {
  return { id: `p${n}`, name: `Rotate ${n}`, kind: 'rotate', suppressed: false, target, axis, angle: { expr: angle }, copy };
}

function scale(n: number, target: string, factor: string, copy = false): ScaleFeature {
  return { id: `p${n}`, name: `Scale ${n}`, kind: 'scale', suppressed: false, target, factor: { expr: factor }, copy };
}

/** The kernel's view of a body of a run: volume, box, face and edge counts, and validity. */
function shapeOf(run: RegenResult, bodyId: string) {
  const b = run.bodies.get(bodyId);
  if (!b) throw new Error(`no body ${bodyId} in this run`);
  const p = kernel.session.properties(b.token);
  return { volume: p.volume, min: p.bbox.min, max: p.bbox.max, faces: p.faces, edges: p.edges, valid: p.valid };
}

const BOX_F2 = { min: [0, 0, 0], max: [40, 20, 10] };

/** Box corners are kernel numbers: they agree with the hand values to a few 1e-13 mm, so they are compared to 1e-6 mm. */
function near(actual: readonly number[], expected: readonly number[]): void {
  expect(actual.length).toBe(expected.length);
  expected.forEach((e, i) => expect(actual[i]).toBeCloseTo(e, 6));
}
const F2_VOLUME = 8000;
const F5_VOLUME = 5400;

describe('move: an offset of three lengths, any sign', () => {
  it('a move of f2 by 10 mm along X, not copied, moves the body in place', async () => {
    const run = await regenerate(withSteps(move(1, 'f2', '10 mm', '0 mm', '0 mm')));
    expect(run.features.get('p1')).toEqual({ state: 'ok' });
    expect([...run.bodies.keys()].sort()).toEqual(['f2', 'f5']);
    const f2 = shapeOf(run, 'f2');
    expect(f2.volume).toBeCloseTo(F2_VOLUME, 6);
    near(f2.min, [10, 0, 0]);
    near(f2.max, [50, 20, 10]);
    expect(f2.faces).toBe(6);
    expect(f2.edges).toBe(12);
    expect(f2.valid).toBe(true);
    // The other body is not touched.
    near(shapeOf(run, 'f5').min, [0, 0, 0]);
    expect(shapeOf(run, 'f5').volume).toBeCloseTo(F5_VOLUME, 6);
  });

  it('a move with negative and zero components lands the box at [-5, 35] x [0, 20] x [3, 13]', async () => {
    const run = await regenerate(withSteps(move(1, 'f2', '-5 mm', '0 mm', '3 mm')));
    const f2 = shapeOf(run, 'f2');
    expect(f2.volume).toBeCloseTo(F2_VOLUME, 6);
    near(f2.min, [-5, 0, 3]);
    near(f2.max, [35, 20, 13]);
    expect(f2.valid).toBe(true);
  });

  it('a zero-length move (0, 0, 0) changes nothing: the box is where it was', async () => {
    const run = await regenerate(withSteps(move(1, 'f2', '0 mm', '0 mm', '0 mm')));
    expect(run.features.get('p1')).toEqual({ state: 'ok' });
    const f2 = shapeOf(run, 'f2');
    expect(f2.volume).toBeCloseTo(F2_VOLUME, 6);
    near(f2.min, BOX_F2.min);
    near(f2.max, BOX_F2.max);
  });

  it('a move with copy makes a new body with the move id, and f2 stays where it was', async () => {
    const run = await regenerate(withSteps(move(1, 'f2', '10 mm', '0 mm', '0 mm', true)));
    expect(run.features.get('p1')).toEqual({ state: 'ok' });
    expect([...run.bodies.keys()].sort()).toEqual(['f2', 'f5', 'p1']);
    const original = shapeOf(run, 'f2');
    near(original.min, BOX_F2.min);
    near(original.max, BOX_F2.max);
    expect(original.volume).toBeCloseTo(F2_VOLUME, 6);
    const copy = shapeOf(run, 'p1');
    expect(copy.volume).toBeCloseTo(F2_VOLUME, 6);
    near(copy.min, [10, 0, 0]);
    near(copy.max, [50, 20, 10]);
    expect(copy.valid).toBe(true);
  });

  it('a move of a body that is not in the model is refused, and names the step', async () => {
    const run = await regenerate(withSteps(move(1, 'nope', '10 mm', '0 mm', '0 mm')));
    expect(run.features.get('p1')).toMatchObject({ state: 'error' });
    expect((run.features.get('p1') as { message: string }).message).toContain('Move 1');
  });

  it('a move whose offset has no unit is refused in words, not built', async () => {
    const run = await regenerate(withSteps(move(1, 'f2', '10', '0 mm', '0 mm')));
    expect(run.features.get('p1')).toMatchObject({ state: 'error' });
    expect(run.bodies.get('f2')).toBeUndefined();
  });
});

describe('rotate: a turn about an axis, any sign', () => {
  it('a 90 degree turn about Z in place maps [0,40] x [0,20] to [-20,0] x [0,40]', async () => {
    const run = await regenerate(withSteps(rotate(2, 'f2', Z, '90 deg')));
    expect(run.features.get('p2')).toEqual({ state: 'ok' });
    const f2 = shapeOf(run, 'f2');
    expect(f2.volume).toBeCloseTo(F2_VOLUME, 6);
    expect(f2.min[0]).toBeCloseTo(-20, 6);
    expect(f2.max[0]).toBeCloseTo(0, 6);
    expect(f2.min[1]).toBeCloseTo(0, 6);
    expect(f2.max[1]).toBeCloseTo(40, 6);
    expect(f2.max[2]).toBeCloseTo(10, 6);
    expect(f2.faces).toBe(6);
    expect(f2.valid).toBe(true);
  });

  it('a -90 degree turn about Z maps [0,40] x [0,20] to [0,20] x [-40,0]', async () => {
    const run = await regenerate(withSteps(rotate(2, 'f2', Z, '-90 deg')));
    const f2 = shapeOf(run, 'f2');
    expect(f2.volume).toBeCloseTo(F2_VOLUME, 6);
    expect(f2.min[0]).toBeCloseTo(0, 6);
    expect(f2.max[0]).toBeCloseTo(20, 6);
    expect(f2.min[1]).toBeCloseTo(-40, 6);
    expect(f2.max[1]).toBeCloseTo(0, 6);
    expect(f2.valid).toBe(true);
  });

  it('a 180 degree turn about X maps y in [0,20] to [-20,0] and z in [0,10] to [-10,0]', async () => {
    const run = await regenerate(withSteps(rotate(2, 'f2', X, '180 deg')));
    const f2 = shapeOf(run, 'f2');
    expect(f2.volume).toBeCloseTo(F2_VOLUME, 6);
    expect(f2.min[0]).toBeCloseTo(0, 6);
    expect(f2.max[0]).toBeCloseTo(40, 6);
    expect(f2.min[1]).toBeCloseTo(-20, 6);
    expect(f2.max[1]).toBeCloseTo(0, 6);
    expect(f2.min[2]).toBeCloseTo(-10, 6);
    expect(f2.max[2]).toBeCloseTo(0, 6);
  });

  it('a turn about the top edge of the side face e1 (an edge axis) keeps the box size and moves it about that edge', async () => {
    // The edge runs along X at y = 0, z = 10, from x = 0 to x = 40 (its direction is the edge's own, so the sign of the turn is
    // the edge's direction). A 90 degree turn about it moves the box by its distance from the edge: the 10 mm and 20 mm sides
    // swap, and the x extent stays 40 mm.
    const edgeAxis: AxisRef = { kind: 'edge', edge: edgeRef('f2', 'f2/cap:top', 'f2/lat:e1', [20, 0, 10], 40) };
    const run = await regenerate(withSteps(rotate(2, 'f2', edgeAxis, '90 deg')));
    expect(run.features.get('p2')).toEqual({ state: 'ok' });
    const f2 = shapeOf(run, 'f2');
    expect(f2.volume).toBeCloseTo(F2_VOLUME, 6);
    expect(f2.max[0] - f2.min[0]).toBeCloseTo(40, 6);
    expect(f2.max[1] - f2.min[1]).toBeCloseTo(10, 6);
    expect(f2.max[2] - f2.min[2]).toBeCloseTo(20, 6);
    expect(f2.valid).toBe(true);
  });

  it('a zero-angle turn is the identity: the box is where it was', async () => {
    const run = await regenerate(withSteps(rotate(2, 'f2', Z, '0 deg')));
    expect(run.features.get('p2')).toEqual({ state: 'ok' });
    const f2 = shapeOf(run, 'f2');
    expect(f2.volume).toBeCloseTo(F2_VOLUME, 6);
    near(f2.min, BOX_F2.min);
    near(f2.max, BOX_F2.max);
  });

  it('a turn with copy makes a new body with the rotate id, and f2 stays where it was', async () => {
    const run = await regenerate(withSteps(rotate(2, 'f5', Z, '90 deg', true)));
    expect(run.features.get('p2')).toEqual({ state: 'ok' });
    expect([...run.bodies.keys()].sort()).toEqual(['f2', 'f5', 'p2']);
    const original = shapeOf(run, 'f5');
    near(original.min, [0, 0, 0]);
    near(original.max, [30, 15, 12]);
    expect(original.volume).toBeCloseTo(F5_VOLUME, 6);
    const turned = shapeOf(run, 'p2');
    expect(turned.volume).toBeCloseTo(F5_VOLUME, 6);
    expect(turned.min[0]).toBeCloseTo(-15, 6);
    expect(turned.max[0]).toBeCloseTo(0, 6);
    expect(turned.max[1]).toBeCloseTo(30, 6);
    expect(turned.valid).toBe(true);
  });
});

describe('scale: a uniform factor about the model origin', () => {
  it('a factor of 2 in place makes the box [0,80] x [0,40] x [0,20] with eight times the volume', async () => {
    const run = await regenerate(withSteps(scale(3, 'f2', '2')));
    expect(run.features.get('p3')).toEqual({ state: 'ok' });
    const f2 = shapeOf(run, 'f2');
    expect(f2.volume).toBeCloseTo(8 * F2_VOLUME, 4);
    near(f2.min, [0, 0, 0]);
    near(f2.max, [80, 40, 20]);
    expect(f2.faces).toBe(6);
    expect(f2.edges).toBe(12);
    expect(f2.valid).toBe(true);
  });

  it('a factor of 0.5 after a move of 10 mm scales about the origin: the box lands at [5,25] x [0,10] x [0,5]', async () => {
    const run = await regenerate(withSteps(move(1, 'f2', '10 mm', '0 mm', '0 mm'), scale(3, 'f2', '0.5')));
    expect(run.features.get('p1')).toEqual({ state: 'ok' });
    expect(run.features.get('p3')).toEqual({ state: 'ok' });
    const f2 = shapeOf(run, 'f2');
    expect(f2.volume).toBeCloseTo(F2_VOLUME / 8, 6);
    expect(f2.min[0]).toBeCloseTo(5, 6);
    expect(f2.max[0]).toBeCloseTo(25, 6);
    expect(f2.max[1]).toBeCloseTo(10, 6);
    expect(f2.max[2]).toBeCloseTo(5, 6);
    expect(f2.valid).toBe(true);
  });

  it('a scale with copy leaves f2 at 8000 mm^3 and makes the scaled body with the scale id at 64000 mm^3', async () => {
    const run = await regenerate(withSteps(scale(3, 'f2', '2', true)));
    expect([...run.bodies.keys()].sort()).toEqual(['f2', 'f5', 'p3']);
    expect(shapeOf(run, 'f2').volume).toBeCloseTo(F2_VOLUME, 6);
    near(shapeOf(run, 'f2').max, BOX_F2.max);
    expect(shapeOf(run, 'p3').volume).toBeCloseTo(8 * F2_VOLUME, 4);
    near(shapeOf(run, 'p3').max, [80, 40, 20]);
  });

  it('a factor of 1 is the identity', async () => {
    const run = await regenerate(withSteps(scale(3, 'f2', '1')));
    const f2 = shapeOf(run, 'f2');
    expect(f2.volume).toBeCloseTo(F2_VOLUME, 6);
    near(f2.max, BOX_F2.max);
  });

  it('a factor of zero is refused: it would flatten the body, and the step names the factor', async () => {
    const run = await regenerate(withSteps(scale(3, 'f2', '0')));
    expect(run.features.get('p3')).toMatchObject({ state: 'error', code: 'SCALE_FACTOR' });
    const state = run.features.get('p3') as { message: string };
    expect(state.message).toContain('Scale 3');
    expect(state.message).toContain('greater than zero');
    expect(run.bodies.get('f2')).toBeUndefined();
  });

  it('a factor of 0.0001 shrinks the body to a ten-thousandth of its size: it is built, not refused', async () => {
    const run = await regenerate(withSteps(scale(3, 'f2', '0.0001')));
    expect(run.features.get('p3')).toEqual({ state: 'ok' });
    const f2 = shapeOf(run, 'f2');
    expect(f2.volume).toBeCloseTo(F2_VOLUME * 1e-12, 18);
    expect(f2.max[0]).toBeCloseTo(0.004, 9);
    expect(f2.valid).toBe(true);
  });

  it('a negative factor is refused the same way', async () => {
    const run = await regenerate(withSteps(scale(3, 'f2', '-2')));
    expect(run.features.get('p3')).toMatchObject({ state: 'error', code: 'SCALE_FACTOR' });
  });
});

describe('a kernel refusal is a typed error that names the step and its likely cause', () => {
  it.each([
    ['move', withSteps(move(1, 'f2', '10 mm', '0 mm', '0 mm')), 'Move 1', 'closed solid'],
    ['rotate', withSteps(rotate(2, 'f2', Z, '90 deg')), 'Rotate 2', 'closed solid'],
    ['scale', withSteps(scale(3, 'f2', '2')), 'Scale 3', 'kernel size limit'],
  ] as const)('a %s the kernel refuses is KERNEL_FAILED, names the step, and gives a likely cause', async (_kind, doc, name, causeWords) => {
    const kernel2 = new FakeKernel({ failWhen: (op) => (op.op === 'transform' ? 'the transform is refused' : undefined) });
    const regen = new Regenerator({ kernel: kernel2, solver: new FakeSolver() });
    try {
      const run = await regen.regenerate(doc, { generation: 1 });
      const state = run.current.features.get(doc.features.at(-1)!.id);
      expect(state).toMatchObject({ state: 'error', code: 'KERNEL_FAILED', kernelCode: 'FAILED_OPERATION' });
      const failed = state as { message: string; likelyCause?: string };
      expect(failed.message.startsWith(`${name.split(' ')[0]} "${name}": `)).toBe(true);
      expect(failed.likelyCause).toContain(causeWords);
      // The refused step makes no body of its own.
      expect(run.current.bodies.has(doc.features.at(-1)!.id)).toBe(false);
    } finally {
      await regen.dispose();
    }
  });
});

describe('the steps keep face names, so a later step can still use the body', () => {
  it('a fillet after a move finds its edges and gives the same volume as the fillet without the move', async () => {
    const sample = sampleDocument({ chamfer: false });
    const fillet = sample.features.find((f) => f.id === 'f3')!;
    const withoutMove: ModelDocument = { ...sample };
    const at = sample.features.findIndex((f) => f.id === 'f2');
    const features = [...sample.features];
    features.splice(at + 1, 0, move(1, 'f2', '10 mm', '0 mm', '0 mm'));
    const withMove: ModelDocument = { ...sample, features };
    expect(fillet.kind).toBe('fillet');

    const plain = await regenerate(withoutMove);
    const moved = await regenerate(withMove);
    expect(moved.features.get('f3')).toEqual({ state: 'ok' });
    const a = shapeOf(plain, 'f2');
    const b = shapeOf(moved, 'f2');
    expect(b.volume).toBeCloseTo(a.volume, 6);
    expect(b.faces).toBe(a.faces);
    expect(b.min[0]).toBeCloseTo(10, 6);
    expect(b.valid).toBe(true);
  });
});

describe('the steps on the real kernel: free memory and a file that reloads', () => {
  it('regenerating a move, a turn and a scale five times leaves the live tokens where they started', async () => {
    const doc = withSteps(move(1, 'f2', '10 mm', '0 mm', '0 mm'), rotate(2, 'f5', Z, '90 deg', true), scale(3, 'f2', '2', true));
    const once = async () => {
      const regen = new Regenerator({ kernel, solver: new FakeSolver() });
      await regen.regenerate(doc, { generation: 1 });
      await regen.dispose();
    };
    await once();
    const base = kernel.liveTokens();
    for (let i = 0; i < 5; i++) await once();
    expect(kernel.liveTokens()).toBe(base);
  }, 120_000);

  it('a file with a move saves, loads and regenerates to the same geometry', async () => {
    const doc = withSteps(move(1, 'f2', '10 mm', '0 mm', '0 mm'), rotate(2, 'f5', Z, '90 deg', true));
    const text = serializeProject(doc, STAMP);
    const back = parseProject(text).document;
    expect(modelMeaning(back)).toEqual(modelMeaning(doc));
    expect(serializeProject(back, STAMP)).toBe(text);

    const first = await regenerate(doc);
    const reloaded = await regenerate(back);
    expect(reloaded.features.get('p1')).toEqual({ state: 'ok' });
    expect(shapeOf(reloaded, 'f2')).toEqual(shapeOf(first, 'f2'));
    expect(shapeOf(reloaded, 'p2')).toEqual(shapeOf(first, 'p2'));
    expect(shapeOf(reloaded, 'f2').min[0]).toBeCloseTo(10, 6);
    expect(shapeOf(reloaded, 'p2').volume).toBeCloseTo(F5_VOLUME, 6);
  });
});
