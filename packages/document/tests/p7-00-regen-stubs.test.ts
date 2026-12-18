// P7-00 regeneration: a failing feature is shown in its own words, the features before it are kept, the features after it are
// blocked, and the last valid model stays on screen. No kind is a stub any more: the fake kernel fails the sweep (f9), which
// is the failing feature used here.
import { describe, expect, it } from 'vitest';
import { Regenerator } from '../src/regen';
import { FakeKernel } from '../src/testing/fake-kernel';
import { FakeSolver } from '../src/testing/fake-solver';
import { sampleDocument } from '../src/testing/fixtures';
import type { Feature, ModelDocument } from '../src/schema/types';
import { allKindsDocument, newKindFeatures } from './p7-00-fixture';

function fresh() {
  const kernel = new FakeKernel();
  const regen = new Regenerator({ kernel, solver: new FakeSolver() });
  return { regen };
}

const withFeatures = (...extra: Feature[]): ModelDocument => {
  const base = sampleDocument();
  return { ...base, features: [...base.features, ...extra] };
};

const example = (id: string): Feature => newKindFeatures().find((f) => f.id === id)!;

describe('P7-00 regeneration stubs: what comes after a stub, and what was shown before it', () => {
  it('the last valid model stays on screen while the failed feature is shown in the tree', async () => {
    const { regen } = fresh();
    const good = await regen.regenerate(sampleDocument(), { generation: 1 });
    expect(good.current.status).toBe('ok');
    expect([...good.current.bodies.keys()].sort()).toEqual(['f2', 'f5']);

    const bad = await regen.regenerate(withFeatures(example('f9')), { generation: 2 });
    expect(bad.current.features.get('f9')).toMatchObject({ state: 'error', code: expect.any(String) });
    expect(bad.viewport?.generation).toBe(1);
    expect([...(bad.viewport?.bodies.keys() ?? [])].sort()).toEqual(['f2', 'f5']);
  });

  it('a run with nothing changed recomputes nothing, and a failed feature is not run again', async () => {
    const { regen } = fresh();
    const doc = withFeatures(example('f9'));
    await regen.regenerate(doc, { generation: 1 });
    const again = await regen.regenerate(doc, { generation: 2 });
    expect(again.current.stats.recomputed).toEqual([]);
    expect(again.current.features.get('f9')).toMatchObject({ state: 'error', code: expect.any(String) });
  });

  it('a file that holds an unknown kind still gives unsupported, not a stub failure', async () => {
    const { regen } = fresh();
    const doc = withFeatures({ id: 'x1', name: 'Spin 1', kind: 'unknown', originalKind: 'spin', suppressed: false, raw: {} });
    const run = await regen.regenerate(doc, { generation: 1 });
    expect(run.current.features.get('x1')).toEqual({ state: 'unsupported', kind: 'spin' });
  });

  it('the sample part with every new kind regenerates, and each failure is in its own feature', async () => {
    const { regen } = fresh();
    const run = await regen.regenerate(allKindsDocument(), { generation: 1 });
    const states = Object.fromEntries([...run.current.features].map(([id, s]) => [id, s.state]));
    expect(states).toMatchObject({ s1: 'ok', f2: 'ok', f3: 'ok', s4: 'ok', f5: 'ok', f6: 'ok' });
    // Split (P7-01) on the XY plane, the bottom face of the block: it does not cut the body, so it is refused in words.
    expect(run.current.features.get('f7')).toMatchObject({ state: 'error', code: 'SPLIT_MISSES' });
    // The helix is built (P7-02): it makes no body, so its state is ok. The sweep that follows it is evaluated: the fake kernel
    // does not sweep, so the sweep fails in its own words.
    expect(run.current.features.get('f8')).toEqual({ state: 'ok' });
    expect(run.current.features.get('f9')).toMatchObject({ state: 'error', code: expect.any(String) });
  });
});
