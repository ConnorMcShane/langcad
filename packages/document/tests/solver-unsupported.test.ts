// A sketch the solver cannot handle is unsupported: a reportable state, not a failure, and not a guess. Its
// dependents are blocked. An ordinary solver exception is still an error on the feature.

import { describe, expect, it } from 'vitest';
import type { SketchSolver, SolveRequest, SolveResult } from '../src/contracts/solver';
import { Regenerator } from '../src/regen';
import { FakeKernel } from '../src/testing/fake-kernel';
import { sampleDocument } from '../src/testing/fixtures';

class RefusingSolver implements SketchSolver {
  calls = 0;
  constructor(private readonly error: unknown) {}
  async solve(_req: SolveRequest): Promise<SolveResult> {
    this.calls++;
    throw this.error;
  }
  async dispose(): Promise<void> {
    /* nothing to release */
  }
}

describe('unsupported sketches', () => {
  it('a sketch the solver reports as unsupported is unsupported, and the features that use it are blocked', async () => {
    const solver = new RefusingSolver(Object.assign(new Error('parallel constraints are not supported'), { name: 'SketchUnsupported', reason: 'parallel' }));
    const regen = new Regenerator({ kernel: new FakeKernel(), solver });
    const run = await regen.regenerate(sampleDocument({ fillet: false, chamfer: false }), { generation: 1 });
    expect(solver.calls).toBeGreaterThan(0);
    expect(run.current.features.get('s1')).toEqual({ state: 'unsupported', kind: 'sketch: parallel' });
    expect(run.current.features.get('f2')).toMatchObject({ state: 'blocked' });
    expect(run.current.status).toBe('failed');
    expect(run.current.bodies.size).toBe(0);
  });

  it('an ordinary solver exception stays an error on the feature, not an unsupported state', async () => {
    const solver = new RefusingSolver(new Error('solver crashed'));
    const regen = new Regenerator({ kernel: new FakeKernel(), solver });
    const run = await regen.regenerate(sampleDocument({ fillet: false, chamfer: false }), { generation: 1 });
    expect(run.current.features.get('s1')).toMatchObject({ state: 'error', code: 'INTERNAL' });
  });
});
