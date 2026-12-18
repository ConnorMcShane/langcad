// P8-00 regeneration: each new step kind is a stub that fails with NOT_BUILT_YET in its own words. The last valid model stays on
// screen, the features after a stub are blocked, and a run recomputes only what changed. A sketch with P8-00 entities fails the same way.
import { describe, expect, it } from 'vitest';
import { Regenerator } from '../src/regen';
import { KIND_LABELS } from '../src/schema/kinds';
import type { Feature, ModelDocument } from '../src/schema/types';
import { FakeKernel } from '../src/testing/fake-kernel';
import { FakeSolver } from '../src/testing/fake-solver';
import { sampleDocument } from '../src/testing/fixtures';
import { p8Document, p8Example, p8StepFeatures } from './p8-00-fixture';

function fresh() {
  return new Regenerator({ kernel: new FakeKernel(), solver: new FakeSolver() });
}

const withFeatures = (...extra: Feature[]): ModelDocument => {
  const base = sampleDocument();
  return { ...base, features: [...base.features, ...extra] };
};

/** The kinds P8-02 built: their regeneration is tested in p8-02-regen.test.ts, so they are no longer stubs. */
const BUILT_IN_P8_02 = new Set(['thicken', 'draft', 'rib', 'surface']);

describe('P8-00 regeneration stubs: each kind fails in its own words', () => {
  it.each(p8StepFeatures().filter((f) => !BUILT_IN_P8_02.has(f.kind)).map((f) => [f.kind, f.id] as const))('a %s stub fails NOT_BUILT_YET and keeps the last valid model', async (kind, id) => {
    const regen = fresh();
    const good = await regen.regenerate(sampleDocument(), { generation: 1 });
    expect(good.current.status).toBe('ok');

    const bad = await regen.regenerate(withFeatures(p8Example(id)), { generation: 2 });
    expect(bad.current.features.get(id)).toMatchObject({ state: 'error', code: 'NOT_BUILT_YET', message: `${KIND_LABELS[kind as keyof typeof KIND_LABELS]} is not built yet.` });
    // Only the new feature was run: everything before it was kept from the first run.
    expect(bad.current.stats.recomputed).toEqual([id]);
    // The last valid model stays on screen.
    expect(bad.viewport?.generation).toBe(1);
    expect([...(bad.viewport?.bodies.keys() ?? [])].sort()).toEqual(['f2', 'f5']);
  });

  it('the features after a stub are blocked, and the stub is the only feature that failed', async () => {
    const regen = fresh();
    // p1 moves f2 and, not copying, writes it. p3 scales f2 after it, so p3 cannot run.
    const run = await regen.regenerate(withFeatures(p8Example('p1'), p8Example('p3')), { generation: 1 });
    expect(run.current.features.get('p1')).toMatchObject({ state: 'error', code: 'NOT_BUILT_YET' });
    expect(run.current.features.get('p3')).toMatchObject({ state: 'blocked' });
  });

  it('a copy of a body is a stub too, and the original body is still on screen after the first valid run', async () => {
    const regen = fresh();
    await regen.regenerate(sampleDocument(), { generation: 1 });
    const run = await regen.regenerate(withFeatures(p8Example('p2')), { generation: 2 });
    expect(run.current.features.get('p2')).toMatchObject({ state: 'error', code: 'NOT_BUILT_YET', message: 'Rotate is not built yet.' });
    expect([...(run.viewport?.bodies.keys() ?? [])].sort()).toEqual(['f2', 'f5']);
  });
});

describe('P8-00 regeneration: a sketch with the P8-00 entities', () => {
  it('fails NOT_BUILT_YET in plain words, names the first new entity, and keeps the last valid model', async () => {
    const regen = fresh();
    await regen.regenerate(sampleDocument(), { generation: 1 });
    const sketch = p8Document().features.find((f) => f.id === 'p8s')!;
    const run = await regen.regenerate({ ...sampleDocument(), features: [...sampleDocument().features, sketch] }, { generation: 2 });
    expect(run.current.features.get('p8s')).toMatchObject({ state: 'error', code: 'NOT_BUILT_YET', message: 'Ellipse in "P8 sketch" is not built yet.' });
    expect(run.viewport?.generation).toBe(1);
  });

  it('a sketch with no P8-00 entities is not affected by them', async () => {
    const regen = fresh();
    const run = await regen.regenerate(sampleDocument(), { generation: 1 });
    expect(run.current.features.get('s1')).toEqual({ state: 'ok' });
  });
});
