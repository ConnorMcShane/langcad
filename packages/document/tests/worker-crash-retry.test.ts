// A worker that stops during a kernel call is replaced by the client, with a new session. The run that was in
// progress must be retried on the new session, not reported as a failed feature. A crash that does not change
// the session is an error on the feature, so it is never retried forever.

import { describe, expect, it } from 'vitest';
import type { GeometryKernel, KernelOp, KernelResult, ShapeToken, TessellatedBody, TessellationQuality } from '../src/contracts/kernel';
import { Regenerator } from '../src/regen';
import { FakeKernel } from '../src/testing/fake-kernel';
import { FakeSolver } from '../src/testing/fake-solver';
import { sampleDocument } from '../src/testing/fixtures';

function workerCrashed(message: string): Error {
  return Object.assign(new Error(message), { name: 'KernelError', code: 'WORKER_CRASHED', reason: 'WORKER_CRASHED' });
}

/** Wraps a FakeKernel. The first extrude finds the worker gone: the session changes to a new one, as a restart does. */
class CrashOnce implements GeometryKernel {
  sessionId = 'session-1';
  readonly capabilities;
  readonly inner = new FakeKernel();
  crashes = 0;
  constructor(private readonly crashOnSessionChange: boolean) {
    this.capabilities = this.inner.capabilities;
  }
  run(op: KernelOp, inputs: readonly ShapeToken[], options?: { readonly signal?: AbortSignal }): Promise<KernelResult> {
    if (op.op === 'extrude' && this.crashes === 0) {
      this.crashes++;
      if (this.crashOnSessionChange) this.sessionId = 'session-2';
      return Promise.reject(workerCrashed('the kernel worker failed: stopped'));
    }
    return this.inner.run(op, inputs, options);
  }
  release(token: ShapeToken): Promise<void> {
    return this.inner.release(token);
  }
  tessellate(token: ShapeToken, quality: TessellationQuality): Promise<TessellatedBody> {
    return this.inner.tessellate(token, quality);
  }
  dispose(): Promise<void> {
    return this.inner.dispose();
  }
}

describe('a worker that stops during a run', () => {
  it('is retried on the replacement session, and the model is built', async () => {
    const kernel = new CrashOnce(true);
    const regen = new Regenerator({ kernel, solver: new FakeSolver() });
    const run = await regen.regenerate(sampleDocument({ fillet: false, chamfer: false }), { generation: 1 });
    expect(kernel.crashes).toBe(1);
    expect(run.current.status).toBe('ok');
    expect(run.current.features.get('f2')).toEqual({ state: 'ok' });
  });

  it('when the session did not change, the failure is reported on the feature and is not retried', async () => {
    const kernel = new CrashOnce(false);
    const regen = new Regenerator({ kernel, solver: new FakeSolver() });
    const run = await regen.regenerate(sampleDocument({ fillet: false, chamfer: false }), { generation: 1 });
    expect(kernel.crashes).toBe(1);
    expect(run.current.features.get('f2')).toMatchObject({ state: 'error', kernelCode: 'WORKER_CRASHED' });
  });
});
