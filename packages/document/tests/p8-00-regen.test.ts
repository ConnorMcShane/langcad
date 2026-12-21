// P8-00 regeneration: the step kinds are all built by now (move, rotate and scale in P8-01, thicken, draft, rib and surface in P8-02),
// so what still fails with NOT_BUILT_YET is a sketch that holds an unbuilt P8-00 entity (ellipse, text, copied edge). Such a sketch
// fails in its own words, the last valid model stays on screen, the features after it are blocked, and a run recomputes only what
// changed. The built kinds are tested in p8-01-move-rotate-scale.test.ts and p8-02-regen.test.ts.
import { describe, expect, it } from 'vitest';
import { Regenerator } from '../src/regen';
import { FakeKernel } from '../src/testing/fake-kernel';
import { FakeSolver } from '../src/testing/fake-solver';
import { sampleDocument } from '../src/testing/fixtures';
import { p8Document } from './p8-00-fixture';

function fresh() {
  return new Regenerator({ kernel: new FakeKernel(), solver: new FakeSolver() });
}


// P8-07 builds the ellipse and the copied edge, and text is built now too (Codex's sketch text work). No P8-00 entity is
// unbuilt any more, so no sketch fails NOT_BUILT_YET for one. The ellipse's tests are in p8-07-ellipse.test.ts; the copied
// edge's are in p8-07-projected-edge.test.ts.

describe('P8-00 regeneration: a sketch with the P8-00 entities', () => {
  it('text is built: the sketch no longer fails NOT_BUILT_YET for it', async () => {
    const regen = fresh();
    await regen.regenerate(sampleDocument(), { generation: 1 });
    const sketch = p8Document().features.find((f) => f.id === 'p8s')!;
    const run = await regen.regenerate({ ...sampleDocument(), features: [...sampleDocument().features, sketch] }, { generation: 2 });
    // The text no longer fails NOT_BUILT_YET. The sample model has no body that the fixture's copied edge can match, so the
    // sketch reports that edge, which is the correct, separate failure.
    expect(run.current.features.get('p8s')).not.toMatchObject({ code: 'NOT_BUILT_YET' });
    expect(run.current.features.get('p8s')).toMatchObject({ state: 'error', code: 'COPIED_EDGE_LOST' });
  });

  it('a sketch with no P8-00 entities is not affected by them', async () => {
    const regen = fresh();
    const run = await regen.regenerate(sampleDocument(), { generation: 1 });
    expect(run.current.features.get('s1')).toEqual({ state: 'ok' });
  });
});
