// P8-00 regeneration: the step kinds are all built by now (move, rotate and scale in P8-01, thicken, draft, rib and surface in P8-02),
// so what still fails with NOT_BUILT_YET is a sketch that holds an unbuilt P8-00 entity (ellipse, text, copied edge). Such a sketch
// fails in its own words, the last valid model stays on screen, the features after it are blocked, and a run recomputes only what
// changed. The built kinds are tested in p8-01-move-rotate-scale.test.ts and p8-02-regen.test.ts.
import { describe, expect, it } from 'vitest';
import { Regenerator } from '../src/regen';
import type { Feature, ModelDocument, SketchFeature } from '../src/schema/types';
import { FakeKernel } from '../src/testing/fake-kernel';
import { FakeSolver } from '../src/testing/fake-solver';
import { sampleDocument } from '../src/testing/fixtures';
import { p8Document, p8Sketch } from './p8-00-fixture';

function fresh() {
  return new Regenerator({ kernel: new FakeKernel(), solver: new FakeSolver() });
}

const withFeatures = (...extra: Feature[]): ModelDocument => {
  const base = sampleDocument();
  return { ...base, features: [...base.features, ...extra] };
};

/** The P8 sketch holding only the one unbuilt entity `extra` (the sketch keeps its id and name, so messages read "in \"P8 sketch\""). */
function sketchWith(kind: 'ellipse' | 'text' | 'projectedEdge'): SketchFeature {
  const entity = p8Sketch().extraEntities!.find((e) => e.kind === kind)!;
  return { ...p8Sketch(), extraEntities: [entity] };
}

// P8-07 builds the ellipse and the copied edge, so only text is still unbuilt here. The ellipse's tests are in
// p8-07-ellipse.test.ts; the copied edge's are in p8-07-projected-edge.test.ts.
const UNBUILT: Array<[string, string]> = [
  ['text', 'Text'],
];

describe('P8-00 regeneration stubs: an unbuilt sketch entity fails in its own words', () => {
  it.each(UNBUILT)('a sketch with an unbuilt %s fails NOT_BUILT_YET and keeps the last valid model', async (kind, label) => {
    const regen = fresh();
    const good = await regen.regenerate(sampleDocument(), { generation: 1 });
    expect(good.current.status).toBe('ok');

    const bad = await regen.regenerate(withFeatures(sketchWith(kind as 'text')), { generation: 2 });
    expect(bad.current.features.get('p8s')).toMatchObject({ state: 'error', code: 'NOT_BUILT_YET', message: `${label} in "P8 sketch" is not built yet.` });
    // Only the new sketch was run: everything before it was kept from the first run.
    expect(bad.current.stats.recomputed).toEqual(['p8s']);
    // The last valid model stays on screen.
    expect(bad.viewport?.generation).toBe(1);
    expect([...(bad.viewport?.bodies.keys() ?? [])].sort()).toEqual(['f2', 'f5']);
  });

  it('a feature that uses the unbuilt sketch is blocked, and the sketch is the only feature that failed', async () => {
    const regen = fresh();
    // An extrude whose profile is on the P8 sketch cannot run once the sketch has failed. It is blocked, not failed.
    const extrude: Feature = {
      id: 'x1',
      name: 'Extrude 9',
      kind: 'extrude',
      suppressed: false,
      profiles: [{ sketchId: 'p8s', outer: ['sp1'], holes: [] }],
      direction: { kind: 'oneSide', flip: false },
      extent: { kind: 'blind', distance: { expr: '5 mm' } },
      operation: 'newBody',
    };
    const run = await regen.regenerate(withFeatures(sketchWith('text'), extrude), { generation: 1 });
    expect(run.current.features.get('p8s')).toMatchObject({ state: 'error', code: 'NOT_BUILT_YET' });
    expect(run.current.features.get('x1')).toMatchObject({ state: 'blocked' });
  });
});

describe('P8-00 regeneration: a sketch with the P8-00 entities', () => {
  it('fails NOT_BUILT_YET in plain words, names the first new entity, and keeps the last valid model', async () => {
    const regen = fresh();
    await regen.regenerate(sampleDocument(), { generation: 1 });
    const sketch = p8Document().features.find((f) => f.id === 'p8s')!;
    const run = await regen.regenerate({ ...sampleDocument(), features: [...sampleDocument().features, sketch] }, { generation: 2 });
    // The ellipse is built (P8-07), so the first entity still unbuilt is the text.
    expect(run.current.features.get('p8s')).toMatchObject({ state: 'error', code: 'NOT_BUILT_YET', message: 'Text in "P8 sketch" is not built yet.' });
    expect(run.viewport?.generation).toBe(1);
  });

  it('a sketch with no P8-00 entities is not affected by them', async () => {
    const regen = fresh();
    const run = await regen.regenerate(sampleDocument(), { generation: 1 });
    expect(run.current.features.get('s1')).toEqual({ state: 'ok' });
  });
});
