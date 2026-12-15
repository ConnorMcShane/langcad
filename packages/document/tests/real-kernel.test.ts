// The document engine against the real kernel (packages/kernel over occt-wasm, in Node).
// Test-only: the adapter lives in tests/support and production code does not import it.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Regenerator, type RegenResult } from '../src/regen';
import { FakeSolver } from '../src/testing/fake-solver';
import { replaceFeature, sampleDocument, setParamExpr } from '../src/testing/fixtures';
import type { ModelDocument } from '../src/schema/types';
import type { Feature } from '../src/schema/types';
import { RealKernel, volumeOf } from './support/real-kernel';
import type { ProfileCurve, ProfileRegion } from '../src/contracts/kernel';

const PI = Math.PI;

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

function bodyVolume(run: RegenResult, bodyId: string): number {
  const b = run.bodies.get(bodyId);
  if (!b) throw new Error(`no body ${bodyId} in the current run`);
  return volumeOf(kernel, b.token);
}

function line(label: string, a: [number, number], b: [number, number]): ProfileCurve {
  return { kind: 'line', label, start: a, end: b };
}

describe('real kernel: direct operations', () => {
  it('a rectangle with a circular hole extrudes to the volume of the rectangle minus the hole', async () => {
    const frame = { origin: [0, 0, 0] as const, xDir: [1, 0, 0] as const, normal: [0, 0, 1] as const };
    const region: ProfileRegion = {
      outer: [line('e1', [0, 0], [40, 0]), line('e2', [40, 0], [40, 20]), line('e3', [40, 20], [0, 20]), line('e4', [0, 20], [0, 0])],
      holes: [[{ kind: 'circle', label: 'hole', center: [20, 10], radius: 5 }]],
    };
    const r = await kernel.run({ op: 'extrude', frame, region, from: 0, to: 10 }, []);
    const expected = (800 - PI * 25) * 10;
    expect(volumeOf(kernel, r.shape)).toBeCloseTo(expected, 0);
    expect(r.bounds.min).toEqual([0, 0, 0]);
    expect(r.bounds.max[0]).toBeCloseTo(40, 6);
    expect(r.bounds.max[2]).toBeCloseTo(10, 6);
    await kernel.release(r.shape);
  });

  it('a sweep along a normal from an offset start is positioned by from and to', async () => {
    const frame = { origin: [0, 0, 0] as const, xDir: [1, 0, 0] as const, normal: [0, 0, 1] as const };
    const region: ProfileRegion = {
      outer: [line('s1', [0, 0], [10, 0]), line('s2', [10, 0], [10, 10]), line('s3', [10, 10], [0, 10]), line('s4', [0, 10], [0, 0])],
      holes: [],
    };
    const r = await kernel.run({ op: 'extrude', frame, region, from: 5, to: 9 }, []);
    expect(r.bounds.min[2]).toBeCloseTo(5, 6);
    expect(r.bounds.max[2]).toBeCloseTo(9, 6);
    expect(volumeOf(kernel, r.shape)).toBeCloseTo(100 * 4, 0);
    await kernel.release(r.shape);
  });

  it('releasing an unknown token is a no-op', async () => {
    await expect(kernel.release('no-such-token')).resolves.toBeUndefined();
  });
});

describe('real kernel: through the regenerator', () => {
  it('the sample body is a 40 x 20 x 10 block', async () => {
    const run = await newRegen().regenerate(sampleDocument({ fillet: false, chamfer: false }), { generation: 1 });
    expect(run.current.status).toBe('ok');
    expect(bodyVolume(run.current, 'f2')).toBeCloseTo(8000, 0);
  });

  it('a cut through all removes the overlap of the tool, measured from the target body', async () => {
    const doc: ModelDocument = replaceFeature(sampleDocument({ fillet: false, chamfer: false }), 'f5', (f) => ({
      ...f,
      operation: 'cut',
      target: 'f2',
      extent: { kind: 'throughAll' },
    }) as Feature);
    const run = await newRegen().regenerate(doc, { generation: 1 });
    expect(run.current.features.get('f5')).toEqual({ state: 'ok' });
    // The tool is 30 x 15 and covers the corner of the 40 x 20 block, through its full depth.
    expect(bodyVolume(run.current, 'f2')).toBeCloseTo(8000 - 30 * 15 * 10, 0);
  });

  it('a join adds the tool and subtracts the overlap', async () => {
    const doc: ModelDocument = replaceFeature(sampleDocument({ fillet: false, chamfer: false }), 'f5', (f) => ({
      ...f,
      operation: 'join',
      target: 'f2',
    }) as Feature);
    const run = await newRegen().regenerate(doc, { generation: 1 });
    expect(run.current.features.get('f5')).toEqual({ state: 'ok' });
    const v = bodyVolume(run.current, 'f2');
    expect(v).toBeGreaterThan(8000);
    expect(v).toBeLessThan(8000 + 30 * 15 * 10);
  });

  it('a fillet works on the sample block', async () => {
    const run = await newRegen().regenerate(sampleDocument(), { generation: 1 });
    expect(run.current.features.get('f3')).toEqual({ state: 'ok' });
    // The fillet writes its target body, f2: rounding removes material, so the volume is below 8000.
    const v = bodyVolume(run.current, 'f2');
    expect(v).toBeLessThan(8000);
    expect(v).toBeGreaterThan(7900);
  });

  it('a fillet on an edge keeps its edge identity when the width and the depth change', async () => {
    const regen = newRegen();
    // The fillet removes the edge, so the identity it keeps is the rounded face's key, derived from
    // the source edge (f2/cap:top & f2/lat:e1) and the fillet feature: f3/gen:(source edge).
    const edgeKey = 'f3/gen:(f2/cap:top&f2/lat:e1)';
    const before = await regen.regenerate(sampleDocument(), { generation: 1 });
    expect(keysOf(before.current, 'f2')).toContain(edgeKey);

    let doc = setParamExpr(sampleDocument(), 'width', '60 mm');
    doc = setParamExpr(doc, 'depth', '14 mm');
    const after = await regen.regenerate(doc, { generation: 2 });
    expect(after.current.features.get('f3')).toEqual({ state: 'ok' });
    expect(keysOf(after.current, 'f2')).toContain(edgeKey);
  });

  it('a failed fillet keeps the last valid body, and recovers when the radius is fixed', async () => {
    const regen = newRegen();
    const good = await regen.regenerate(sampleDocument(), { generation: 1 });
    expect(good.current.status).toBe('ok');

    const bad = await regen.regenerate(setParamExpr(sampleDocument(), 'fillet_radius', '100 mm'), { generation: 2 });
    expect(bad.current.features.get('f3')).toMatchObject({ state: 'error', code: 'KERNEL_FAILED', kernelCode: 'FAILED_OPERATION' });
    expect(bad.current.status).toBe('failed');
    // The viewport is the last fully valid run, and its body is still alive in the kernel.
    expect(bad.viewport).not.toBeNull();
    expect(bad.viewport!.generation).toBe(1);
    expect(bad.viewport!.bodies.has('f2')).toBe(true);
    expect(volumeOf(kernel, bad.viewport!.bodies.get('f2')!.token)).toBeGreaterThan(0);

    const fixed = await regen.regenerate(sampleDocument(), { generation: 3 });
    expect(fixed.current.features.get('f3')).toEqual({ state: 'ok' });
    expect(fixed.current.status).toBe('ok');
  });

  it('no tokens leak after 100 edits, and dispose gives every token back', async () => {
    // The kernel is shared by the suite, so the leak check is relative to what was live before.
    const regen = newRegen();
    const baseline = kernel.liveTokens();
    let doc = sampleDocument();
    for (let i = 0; i < 100; i++) {
      if (i % 4 === 0) doc = setParamExpr(doc, 'depth', `${6 + (i % 5)} mm`);
      else if (i % 4 === 1) doc = setParamExpr(doc, 'fillet_radius', `${1 + (i % 3) * 0.5} mm`);
      else if (i % 4 === 2) doc = { ...doc, rollbackFeatureId: i % 8 === 2 ? 'f3' : null };
      else doc = setParamExpr(doc, 'width', `${30 + (i % 6)} mm`);
      await regen.regenerate(doc, { generation: i + 1 });
    }
    // Every token the kernel holds is held by the regenerator, and nothing waits for release.
    expect(kernel.liveTokens() - baseline).toBe(regen.liveTokens);
    expect(regen.pendingReleases).toBe(0);
    expect(regen.failedReleases).toBe(0);
    await regen.dispose();
    expect(kernel.liveTokens()).toBe(baseline);
  });
});

/** Edge keys of a body as the provenance layer tracked them. */
function keysOf(run: RegenResult, bodyId: string): string[] {
  const b = run.bodies.get(bodyId);
  return b ? b.tracked.items.map((i) => i.key) : [];
}
