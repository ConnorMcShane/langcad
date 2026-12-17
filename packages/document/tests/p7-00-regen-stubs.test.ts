// P7-00: each new kind regenerates as a stub that fails with "not built yet". The failure is in that feature only, the
// features before it are kept, the features after it are blocked, and the last valid model stays on screen.
import { describe, expect, it } from 'vitest';
import { Regenerator, type RegenRun } from '../src/regen';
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

const SAMPLE_OK = ['s1', 'f2', 'f3', 's4', 'f5', 'f6'];

// Split, delete part and extrude to a plane are built in P7-01 and have their own tests (p7-01-*.test.ts).
describe('P7-00 regeneration stubs: each kind fails as not built yet, in its own feature only', () => {
  const cases: [string, Feature, string][] = [
    ['helix', example('f8'), 'Helix is not built yet.'],
    ['thread', example('f11'), 'Thread is not built yet.'],
    ['import', example('f13'), 'Import is not built yet.'],
    [
      'loft',
      {
        id: 'l1',
        name: 'Loft 1',
        kind: 'loft',
        suppressed: false,
        profiles: [
          { sketchId: 's1', outer: ['e1', 'e2', 'e3', 'e4'], holes: [] },
          { sketchId: 's4', outer: ['q1', 'q2', 'q3', 'q4'], holes: [] },
        ],
        ruled: false,
        operation: 'newBody',
      },
      'Loft is not built yet.',
    ],
    [
      'sweep',
      { id: 'w1', name: 'Sweep 1', kind: 'sweep', suppressed: false, profiles: [{ sketchId: 's1', outer: ['e1', 'e2', 'e3', 'e4'], holes: [] }], path: { kind: 'edges', edges: [{ featureId: 'f2', type: 'edge', key: 'f2/lat:e1', fingerprint: { type: 'edge', geom: 'line', centroid: [0, 0, 0] }, cardinality: 'one' }] }, corner: 'round', orientation: 'follow', operation: 'newBody' },
      'Sweep is not built yet.',
    ],
  ];

  it.each(cases)('%s: the feature is an error with its stub message, and only it is recomputed', async (_name, feature, message) => {
    const { regen } = fresh();
    const doc = withFeatures(feature);
    const run: RegenRun = await regen.regenerate(doc, { generation: 1 });
    expect(run.current.features.get(feature.id)).toEqual({ state: 'error', code: 'NOT_BUILT_YET', message });
    expect(run.current.status).toBe('failed');
    for (const id of SAMPLE_OK) expect(run.current.features.get(id)).toEqual({ state: 'ok' });
    expect(run.current.stats.recomputed).toContain(feature.id);
  });
});

describe('P7-00 regeneration stubs: what comes after a stub, and what was shown before it', () => {
  it('a delete part of a body from a failed loft is blocked, and says which feature it waits for', async () => {
    const { regen } = fresh();
    // A loft makes a body, so a delete part of that body waits for the loft (a helix makes no body, so it has nothing to wait for).
    const loft: Feature = {
      id: 'l1',
      name: 'Loft 1',
      kind: 'loft',
      suppressed: false,
      profiles: [
        { sketchId: 's1', outer: ['e1', 'e2', 'e3', 'e4'], holes: [] },
        { sketchId: 's4', outer: ['q1', 'q2', 'q3', 'q4'], holes: [] },
      ],
      ruled: false,
      operation: 'newBody',
    };
    const doc = withFeatures(loft, { id: 'd1', name: 'Delete body 1', kind: 'deleteBody', suppressed: false, bodies: ['l1'] });
    const run = await regen.regenerate(doc, { generation: 1 });
    expect(run.current.features.get('l1')).toMatchObject({ state: 'error', code: 'NOT_BUILT_YET' });
    expect(run.current.features.get('d1')).toEqual({ state: 'blocked', because: ['f:l1'] });
  });

  it('the last valid model stays on screen while the failed feature is shown in the tree', async () => {
    const { regen } = fresh();
    const good = await regen.regenerate(sampleDocument(), { generation: 1 });
    expect(good.current.status).toBe('ok');
    expect([...good.current.bodies.keys()].sort()).toEqual(['f2', 'f5']);

    const bad = await regen.regenerate(withFeatures(example('f8')), { generation: 2 });
    expect(bad.current.features.get('f8')).toMatchObject({ state: 'error', code: 'NOT_BUILT_YET' });
    expect(bad.viewport?.generation).toBe(1);
    expect([...(bad.viewport?.bodies.keys() ?? [])].sort()).toEqual(['f2', 'f5']);
  });

  it('a run with nothing changed recomputes nothing, and a failed stub is not run again', async () => {
    const { regen } = fresh();
    const doc = withFeatures(example('f8'));
    await regen.regenerate(doc, { generation: 1 });
    const again = await regen.regenerate(doc, { generation: 2 });
    expect(again.current.stats.recomputed).toEqual([]);
    expect(again.current.features.get('f8')).toEqual({ state: 'error', code: 'NOT_BUILT_YET', message: 'Helix is not built yet.' });
  });

  it('a file that holds an unknown kind still gives unsupported, not a stub failure', async () => {
    const { regen } = fresh();
    const doc = withFeatures({ id: 'x1', name: 'Spin 1', kind: 'unknown', originalKind: 'spin', suppressed: false, raw: {} });
    const run = await regen.regenerate(doc, { generation: 1 });
    expect(run.current.features.get('x1')).toEqual({ state: 'unsupported', kind: 'spin' });
  });

  it('the sample part with every new kind regenerates to one stub failure per feature, and nothing else', async () => {
    const { regen } = fresh();
    const run = await regen.regenerate(allKindsDocument(), { generation: 1 });
    const states = Object.fromEntries([...run.current.features].map(([id, s]) => [id, s.state]));
    expect(states).toMatchObject({ s1: 'ok', f2: 'ok', f3: 'ok', s4: 'ok', f5: 'ok', f6: 'ok' });
    // The fixture split is on the XY plane, the bottom face of the block: it does not cut the body, so it is refused in words.
    expect(run.current.features.get('f7')).toMatchObject({ state: 'error', code: 'SPLIT_MISSES' });
    // The helix is a stub failure, so the sweep and the loft that use it or join its body are blocked.
    expect(run.current.features.get('f8')).toMatchObject({ state: 'error', code: 'NOT_BUILT_YET' });
    expect(run.current.features.get('f9')).toEqual({ state: 'blocked', because: ['f:f8'] });
  });
});
