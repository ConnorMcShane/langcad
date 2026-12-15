// A kernel with no worker yet reports an empty session id. The first run starts the worker, so its session changes
// during the run and the run is retried. The tokens of the first attempt belong to the live session, so they must
// be released, not forgotten: after dispose the kernel holds no token.

import { describe, expect, it } from 'vitest';
import type { GeometryKernel, KernelOp, KernelResult, ShapeToken, TessellatedBody, TessellationQuality } from '../src/contracts/kernel';
import { Regenerator } from '../src/regen';
import { FakeKernel } from '../src/testing/fake-kernel';
import { FakeSolver } from '../src/testing/fake-solver';
import { sampleDocument } from '../src/testing/fixtures';

/** A FakeKernel that starts its session on the first call, as the client starts a worker. It counts live tokens. */
class LazyKernel implements GeometryKernel {
  readonly capabilities;
  readonly inner = new FakeKernel();
  readonly live = new Set<ShapeToken>();
  /** The worker has not started until the first call: no session, as a client with no worker reports. */
  private started = false;
  constructor() {
    this.capabilities = this.inner.capabilities;
  }
  get sessionId(): string {
    return this.started ? this.inner.sessionId : '';
  }
  async run(op: KernelOp, inputs: readonly ShapeToken[], options?: { readonly signal?: AbortSignal }): Promise<KernelResult> {
    this.started = true;
    const r = await this.inner.run(op, inputs, options);
    this.live.add(r.shape);
    return r;
  }
  async release(token: ShapeToken): Promise<void> {
    this.live.delete(token);
    return this.inner.release(token);
  }
  tessellate(token: ShapeToken, quality: TessellationQuality): Promise<TessellatedBody> {
    return this.inner.tessellate(token, quality);
  }
  async dispose(): Promise<void> {
    return this.inner.dispose();
  }
}

describe('session start', () => {
  it('a run that starts the worker releases every token it made, and dispose leaves none live', async () => {
    const kernel = new LazyKernel();
    const regen = new Regenerator({ kernel, solver: new FakeSolver() });
    const run = await regen.regenerate(sampleDocument({ fillet: false, chamfer: false }), { generation: 1 });
    expect(run.current.status).toBe('ok');
    expect(kernel.live.size).toBeGreaterThan(0);
    await regen.dispose();
    expect([...kernel.live]).toEqual([]);
  });
});
