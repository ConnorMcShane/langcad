import { describe, expect, it } from 'vitest';
import { Regenerator, type RegenResult } from '../src/regen';
import { FakeKernel, type FakeKernelOptions } from '../src/testing/fake-kernel';
import { FakeSolver } from '../src/testing/fake-solver';
import { replaceFeature, sampleDocument, setParamExpr } from '../src/testing/fixtures';
import type { ModelDocument } from '../src/schema/types';

function fresh(opts: { cacheLimit?: number; kernel?: FakeKernelOptions } = {}) {
  const kernel = new FakeKernel(opts.kernel);
  const solver = new FakeSolver();
  const regen = new Regenerator({ kernel, solver, cacheLimit: opts.cacheLimit });
  return { kernel, solver, regen };
}

/** Runs a regeneration and returns the current result plus the kernel operations it caused. */
async function step(r: Regenerator, k: FakeKernel, doc: ModelDocument, gen: number, configurationId?: string) {
  const before = k.calls.length;
  const run = await r.regenerate(doc, { generation: gen, configurationId });
  return { run, current: run.current, ops: k.calls.slice(before) };
}

describe('regeneration: provenance and first run', () => {
  it('first run builds both bodies with provenance keys and records kernel calls', async () => {
    const { kernel, regen } = fresh();
    const { current, ops } = await step(regen, kernel, sampleDocument(), 1);
    expect(current.status).toBe('ok');
    expect(ops).toEqual(['extrude', 'fillet', 'extrude', 'chamfer']);
    expect([...current.bodies.keys()].sort()).toEqual(['f2', 'f5']);
    const f2 = current.bodies.get('f2')!.tracked.items.filter((i) => i.kind === 'face').map((i) => i.key);
    expect(f2).toContain('f2/lat:e1');
    expect(f2).toContain('f3/gen:(f2/cap:top&f2/lat:e1)');
  });

  it('records which features were recomputed, in order', async () => {
    const { kernel, regen } = fresh();
    const { current } = await step(regen, kernel, sampleDocument(), 1);
    expect(current.stats.recomputed).toEqual(['s1', 'f2', 'f3', 's4', 'f5', 'f6']);
    expect(current.stats.solverCalls).toBe(2);
  });
});

describe('regeneration: incremental behaviour', () => {
  it('an unchanged document costs nothing: every feature is reused', async () => {
    const { kernel, regen } = fresh();
    const doc = sampleDocument();
    await step(regen, kernel, doc, 1);
    const again = await step(regen, kernel, doc, 2);
    expect(again.current.status).toBe('ok');
    expect(again.ops).toEqual([]);
    expect(again.current.stats.kernelCalls).toBe(0);
    expect(again.current.stats.dirty).toBe(0);
    expect(again.current.stats.recomputed).toEqual([]);
  });

  it('changing the chamfer recomputes only the chamfer', async () => {
    const { kernel, regen } = fresh();
    const doc = sampleDocument();
    await step(regen, kernel, doc, 1);
    const { current, ops } = await step(regen, kernel, setParamExpr(doc, 'chamfer', '2 mm'), 2);
    expect(current.status).toBe('ok');
    expect(ops).toEqual(['chamfer']);
    expect(current.stats.evaluated).toBe(1);
    expect(current.stats.recomputed).toEqual(['f6']);
  });

  it('changing depth2 recomputes body B (extrude and chamfer) and leaves body A alone', async () => {
    const { kernel, regen } = fresh();
    const doc = sampleDocument();
    await step(regen, kernel, doc, 1);
    const { ops, current } = await step(regen, kernel, setParamExpr(doc, 'depth2', '14 mm'), 2);
    expect(ops).toEqual(['extrude', 'chamfer']);
    expect(current.stats.recomputed).toEqual(['f5', 'f6']);
  });

  it('changing depth recomputes body A (extrude, then the fillet that reads fillet_radius)', async () => {
    const { kernel, regen } = fresh();
    const doc = sampleDocument();
    await step(regen, kernel, doc, 1);
    const { ops, current } = await step(regen, kernel, setParamExpr(doc, 'depth', '12 mm'), 2);
    expect(ops).toEqual(['extrude', 'fillet']);
    expect(current.stats.recomputed).toEqual(['f2', 'f3']);
  });

  it('renaming a feature does not recompute it', async () => {
    const { kernel, regen } = fresh();
    const doc = sampleDocument();
    await step(regen, kernel, doc, 1);
    const renamed = replaceFeature(doc, 'f5', (f) => ({ ...f, name: 'Body B base' }));
    const { ops, current } = await step(regen, kernel, renamed, 2);
    expect(ops).toEqual([]);
    expect(current.status).toBe('ok');
  });

  it('undo returns to a cached result with no kernel work (content addressing)', async () => {
    const { kernel, regen } = fresh();
    const doc = sampleDocument();
    await step(regen, kernel, doc, 1);
    await step(regen, kernel, setParamExpr(doc, 'depth2', '14 mm'), 2);
    const back = await step(regen, kernel, doc, 3);
    expect(back.current.status).toBe('ok');
    expect(back.ops).toEqual([]);
    expect(back.current.stats.reused).toBeGreaterThanOrEqual(2);
  });

  it('a configuration override is applied, and switching back is free', async () => {
    const { kernel, regen } = fresh();
    const doc = sampleDocument();
    await step(regen, kernel, doc, 1);
    const thin = await step(regen, kernel, doc, 2, 'thin');
    expect(thin.current.status).toBe('ok');
    expect(thin.current.paramValues.get('pD')).toEqual({ kind: 'num', value: 4, dim: expect.anything() });
    expect(thin.ops).toContain('extrude');
    const back = await step(regen, kernel, doc, 3, 'default');
    expect(back.ops).toEqual([]);
  });
});

describe('regeneration: failures, viewport and blocking', () => {
  it('a failing fillet keeps the last valid viewport and blocks nothing it does not depend on', async () => {
    const { kernel, regen } = fresh();
    const doc = sampleDocument();
    const good = await regen.regenerate(doc, { generation: 1 });
    expect(good.current.status).toBe('ok');

    // 2 * 6 mm is larger than the 10 mm minimum dimension of body A, so the kernel rejects the fillet.
    const bad = setParamExpr(doc, 'fillet_radius', '6 mm');
    const failed = await regen.regenerate(bad, { generation: 2 });
    const cur: RegenResult = failed.current;
    expect(cur.status).toBe('failed');
    const f3 = cur.features.get('f3')!;
    expect(f3).toMatchObject({ state: 'error', code: 'KERNEL_FAILED' });
    expect(cur.bodies.has('f2')).toBe(false);
    expect(cur.bodies.has('f5')).toBe(true);
    expect(cur.features.get('f6')!.state).toBe('ok');
    expect(kernel.calls.length).toBeGreaterThan(0);

    expect(failed.viewport).not.toBeNull();
    expect(failed.viewport!.generation).toBe(1);
    expect(failed.viewport!.bodies.has('f2')).toBe(true);
  });

  it('a feature that depends on a failed feature is blocked, and recovers when the input is fixed', async () => {
    const { regen } = fresh();
    let doc = sampleDocument();
    // A chamfer on body A after the fillet. Its input is the last writer of body A, which is f3.
    doc = {
      ...doc,
      features: [
        ...doc.features,
        {
          id: 'f7',
          name: 'Chamfer 2',
          kind: 'chamfer',
          suppressed: false,
          target: 'f2',
          edges: [{ featureId: 'f2', type: 'edge', key: 'f2/cap:bottom&f2/lat:e3', fingerprint: { type: 'edge', geom: 'line', length: 40, centroid: [20, 20, 0] }, cardinality: 'one' }],
          distance: { expr: 'chamfer' },
        },
      ],
    };
    await regen.regenerate(doc, { generation: 1 });
    const failed = await regen.regenerate(setParamExpr(doc, 'fillet_radius', '6 mm'), { generation: 2 });
    expect(failed.current.features.get('f7')).toMatchObject({ state: 'blocked', because: ['f:f3'] });

    const fixed = await regen.regenerate(doc, { generation: 3 });
    expect(fixed.current.status).toBe('ok');
    expect(fixed.current.features.get('f7')!.state).toBe('ok');
  });

  it('fixing the input again is served from the cache, with no kernel work', async () => {
    const { kernel, regen } = fresh();
    const doc = sampleDocument();
    await step(regen, kernel, doc, 1);
    await step(regen, kernel, setParamExpr(doc, 'fillet_radius', '6 mm'), 2);
    const fixed = await step(regen, kernel, doc, 3);
    expect(fixed.current.status).toBe('ok');
    expect(fixed.ops).toEqual([]);
  });

  it('a parameter cycle is detected, reported, and the features that read it are blocked', async () => {
    const { kernel, regen } = fresh();
    const doc = sampleDocument();
    await regen.regenerate(doc, { generation: 1 });
    const cyclic = setParamExpr(setParamExpr(doc, 'chamfer', 'fillet_radius * 2'), 'fillet_radius', 'chamfer + 0 mm');
    const run = await regen.regenerate(cyclic, { generation: 2 });
    expect(run.current.status).toBe('failed');
    expect(run.current.cycles.length).toBe(1);
    expect(run.current.paramIssues.get('pC')?.message ?? '').toMatch(/cycle/);
    expect(run.current.features.get('f3')!.state).toBe('blocked');
    expect(run.current.features.get('f6')!.state).toBe('blocked');
    expect(run.current.features.get('f5')!.state).toBe('ok');
    void kernel;
  });

  it('a feature-level cycle marks every feature on it as cycle', async () => {
    const { regen } = fresh();
    let doc = sampleDocument();
    doc = replaceFeature(doc, 'f2', (f) => ({
      ...f,
      extent: {
        kind: 'toFace',
        face: { featureId: 'f6', type: 'face', key: 'x', fingerprint: { type: 'face', geom: 'plane', centroid: [0, 0, 0] }, cardinality: 'one' },
      },
    }) as never);
    doc = replaceFeature(doc, 'f5', (f) => ({ ...f, profiles: [{ sketchId: 'f2', outer: [], holes: [] }] }) as never);
    const run = await regen.regenerate(doc, { generation: 1 });
    expect(run.current.status).toBe('failed');
    for (const id of ['f2', 'f5', 'f6']) expect(run.current.features.get(id)!.state).toBe('cycle');
  });

  it('unknown feature kinds are reported as unsupported and do not stop the rest of the tree', async () => {
    const { regen } = fresh();
    const doc = {
      ...sampleDocument(),
      features: [...sampleDocument().features, { id: 'x9', name: 'Loft 9', kind: 'unknown' as const, originalKind: 'loft', suppressed: false, raw: {} }],
    } as ModelDocument;
    const run = await regen.regenerate(doc, { generation: 1 });
    expect(run.current.features.get('x9')).toEqual({ state: 'unsupported', kind: 'loft' });
    expect(run.current.features.get('f6')!.state).toBe('ok');
  });
});

describe('regeneration: suppression, rollback and dry runs', () => {
  it('a suppressed fillet never calls the kernel and passes its input body through', async () => {
    const { kernel, regen } = fresh();
    const doc = replaceFeature(sampleDocument(), 'f3', (f) => ({ ...f, suppressed: true }));
    const run = await regen.regenerate(doc, { generation: 1 });
    expect(run.current.status).toBe('ok');
    expect(kernel.calls).not.toContain('fillet');
    expect(run.current.features.get('f3')).toEqual({ state: 'suppressed' });
    expect(run.current.bodies.get('f2')!.token).toBeDefined();
  });

  it('a suppressed sketch blocks the extrude that uses it, with the reason', async () => {
    const { regen } = fresh();
    const doc = replaceFeature(sampleDocument(), 's4', (f) => ({ ...f, suppressed: true }));
    const run = await regen.regenerate(doc, { generation: 1 });
    expect(run.current.features.get('s4')).toEqual({ state: 'suppressed' });
    expect(run.current.features.get('f5')).toEqual({ state: 'blocked', because: ['f:s4'] });
  });

  it('rollback leaves later features rolled back and never evaluates them', async () => {
    const { kernel, regen } = fresh();
    const doc = { ...sampleDocument(), rollbackFeatureId: 'f3' };
    const run = await regen.regenerate(doc, { generation: 1 });
    expect(run.current.status).toBe('ok');
    expect(run.current.features.get('f5')).toEqual({ state: 'rolledBack' });
    expect(run.current.features.get('f6')).toEqual({ state: 'rolledBack' });
    expect(kernel.calls).toEqual(['extrude', 'fillet']);
    expect(run.current.bodies.has('f5')).toBe(false);
  });

  it('a dry run returns a result but leaves the committed state and the viewport alone', async () => {
    const { kernel, regen } = fresh();
    const doc = sampleDocument();
    const first = await regen.regenerate(doc, { generation: 1 });
    expect(first.viewport!.generation).toBe(1);

    const preview = await regen.regenerate(setParamExpr(doc, 'chamfer', '2 mm'), { generation: 2, dryRun: true });
    expect(preview.current.dryRun).toBe(true);
    expect(preview.current.stats.recomputed).toEqual(['f6']);
    expect(preview.viewport!.generation).toBe(1);

    // The committed state is still the original, so the change is dirty again. The preview filled the
    // cache, so the real run needs no kernel work.
    const again = await regen.regenerate(setParamExpr(doc, 'chamfer', '2 mm'), { generation: 3 });
    expect(again.current.stats.dirty).toBeGreaterThan(0);
    expect(again.current.stats.recomputed).toEqual([]);
    expect(kernel.calls.filter((c) => c === 'chamfer').length).toBe(2); // first run and the preview only
  });
});

describe('regeneration: supersession and tokens', () => {
  it('a superseded run stops at the next kernel call and commits nothing', async () => {
    const { kernel, regen } = fresh();
    const doc = sampleDocument();
    // Two checks pass: the sketch solve and the first extrude. The fillet is the third and is refused.
    let allowed = 2;
    const run1 = await regen.regenerate(doc, { generation: 1, isCurrent: () => allowed-- > 0 });
    expect(run1.current.status).toBe('superseded');
    expect(kernel.calls.length).toBe(1);

    const run2 = await regen.regenerate(doc, { generation: 2 });
    expect(run2.current.status).toBe('ok');
    expect(run2.current.stats.dirty).toBeGreaterThan(0);
    expect(run2.current.stats.kernelCalls).toBe(3);
    expect(run2.current.stats.recomputed).toEqual(['f3', 's4', 'f5', 'f6']);
  });

  it('frees tokens that no holder keeps once the viewport and cache have moved on', async () => {
    const { kernel, regen } = fresh({ cacheLimit: 2 });
    const doc = sampleDocument();
    await regen.regenerate(doc, { generation: 1 });
    await regen.regenerate(setParamExpr(doc, 'depth2', '14 mm'), { generation: 2 });
    await regen.regenerate(setParamExpr(doc, 'depth2', '15 mm'), { generation: 3 });
    // Every kernel result is a token. Some are released, and the rest are exactly those held.
    expect(kernel.liveTokens()).toBeLessThan(kernel.calls.length);
    expect(kernel.liveTokens()).toBe(regen.liveTokens);
    expect(regen.pendingReleases).toBe(0);
  });

  it('bounds the cache: evicted results are recomputed and their tokens are freed', async () => {
    const { kernel, regen } = fresh({ cacheLimit: 2 });
    const doc = sampleDocument();
    await regen.regenerate(doc, { generation: 1 });
    expect(regen.cacheSize).toBe(2);
    // Two different states push the first state out of the two-entry cache.
    await regen.regenerate(setParamExpr(doc, 'depth2', '14 mm'), { generation: 2 });
    await regen.regenerate(setParamExpr(doc, 'depth2', '15 mm'), { generation: 3 });
    expect(regen.cacheSize).toBe(2);
    const back = await regen.regenerate(doc, { generation: 4 });
    expect(back.current.stats.kernelCalls).toBeGreaterThan(0);
    expect(kernel.liveTokens()).toBe(regen.liveTokens);
  });

  it('dispose releases every token and empties the cache', async () => {
    const { kernel, regen } = fresh();
    await regen.regenerate(sampleDocument(), { generation: 1 });
    await regen.dispose();
    expect(regen.cacheSize).toBe(0);
    expect(regen.liveTokens).toBe(0);
    expect(kernel.liveTokens()).toBe(0);
  });
});
