// Regression tests for the P0-27 review: rollback, kernel session changes, foreign kernel errors,
// token leaks, release failures and the cache bound. Each test reproduces the reviewer's probe.

import { describe, expect, it } from 'vitest';
import { Regenerator, type RegenResult } from '../src/regen';
import { TokenLedger, LruCache } from '../src/regen/cache';
import { FakeKernel } from '../src/testing/fake-kernel';
import { FakeSolver } from '../src/testing/fake-solver';
import { sampleDocument, setParamExpr } from '../src/testing/fixtures';
import type { GeometryKernel, KernelOp, KernelResult, ShapeToken, TessellatedBody, TessellationQuality } from '../src/contracts/kernel';
import type { ModelDocument } from '@cad/language';

/** A kernel whose session can change under the regenerator, as a worker restart would. */
class SwitchKernel implements GeometryKernel {
  inner = new FakeKernel();
  readonly capabilities = this.inner.capabilities;
  /** Every token passed to release, in order. */
  readonly released: ShapeToken[] = [];
  get sessionId(): string {
    return this.inner.sessionId;
  }
  /** Replaces the session: a new kernel, and every old token is now stale. */
  restart(): void {
    this.inner = new FakeKernel();
  }
  run(op: KernelOp, inputs: readonly ShapeToken[], options?: { readonly signal?: AbortSignal }): Promise<KernelResult> {
    return this.inner.run(op, inputs, options);
  }
  async release(token: ShapeToken): Promise<void> {
    this.released.push(token);
    return this.inner.release(token);
  }
  tessellate(token: ShapeToken, quality: TessellationQuality): Promise<TessellatedBody> {
    return this.inner.tessellate(token, quality);
  }
  dispose(): Promise<void> {
    return this.inner.dispose();
  }
}

/** A kernel that fails with the given error for one kind of operation. */
class FailingKernel extends FakeKernel {
  constructor(private readonly error: (op: KernelOp) => unknown, private readonly when: (op: KernelOp) => boolean) {
    super();
  }
  override async run(op: KernelOp, inputs: readonly ShapeToken[], options?: { readonly signal?: AbortSignal }): Promise<KernelResult> {
    if (this.when(op)) throw this.error(op);
    return super.run(op, inputs, options);
  }
}

const foreignKernelError = (code: string, reason?: string) =>
  Object.assign(new Error(`kernel: ${code}`), { name: 'KernelError', code, ...(reason ? { reason } : {}) });

function stateOf(run: RegenResult, id: string) {
  return run.features.get(id);
}

/** Every token a live result holds, from the regenerator's view. */
function assertNoLeak(kernel: { liveTokens(): number }, regen: Regenerator): void {
  expect(kernel.liveTokens()).toBe(regen.liveTokens);
  expect(regen.pendingReleases).toBe(0);
}

describe('regression 1: rollback', () => {
  it('moving the rollback point back to the end lets the rolled-back features run again', async () => {
    const regen = new Regenerator({ kernel: new FakeKernel(), solver: new FakeSolver() });
    const doc: ModelDocument = { ...sampleDocument(), rollbackFeatureId: 'f3' };
    const r1 = await regen.regenerate(doc, { generation: 1 });
    expect(stateOf(r1.current, 'f5')).toEqual({ state: 'rolledBack' });

    const r2 = await regen.regenerate({ ...doc, rollbackFeatureId: null }, { generation: 2 });
    expect(stateOf(r2.current, 'f5')).toEqual({ state: 'ok' });
    expect(stateOf(r2.current, 'f6')).toEqual({ state: 'ok' });
    expect(r2.current.bodies.has('f5')).toBe(true);
    expect(r2.current.status).toBe('ok');
  });

  it('moving the rollback point forward re-evaluates features that were rolled back before', async () => {
    const regen = new Regenerator({ kernel: new FakeKernel(), solver: new FakeSolver() });
    const doc: ModelDocument = { ...sampleDocument(), rollbackFeatureId: 'f3' };
    await regen.regenerate(doc, { generation: 1 });
    const r2 = await regen.regenerate({ ...doc, rollbackFeatureId: 'f5' }, { generation: 2 });
    expect(stateOf(r2.current, 'f5')).toEqual({ state: 'ok' });
    expect(stateOf(r2.current, 'f6')).toEqual({ state: 'rolledBack' });
  });

  it('a blocked dependent recovers once its input is available again', async () => {
    const regen = new Regenerator({ kernel: new FakeKernel(), solver: new FakeSolver() });
    const bad = await regen.regenerate(setParamExpr(sampleDocument(), 'chamfer', '-3 mm'), { generation: 1 });
    expect(stateOf(bad.current, 'f6')?.state).toBe('error');
    const good = await regen.regenerate(setParamExpr(sampleDocument(), 'chamfer', '2 mm'), { generation: 2 });
    expect(stateOf(good.current, 'f6')).toEqual({ state: 'ok' });
  });
});

describe('regression 2 and 3: kernel session changes', () => {
  it('a new session makes committed results stale: everything is recomputed and nothing from the old session is reused', async () => {
    const kernel = new SwitchKernel();
    const regen = new Regenerator({ kernel, solver: new FakeSolver() });
    const doc = sampleDocument();
    const first = await regen.regenerate(doc, { generation: 1 });
    const oldSession = kernel.sessionId;
    kernel.restart();
    const second = await regen.regenerate(doc, { generation: 2 });
    expect(second.current.status).toBe('ok');
    expect(second.current.stats.recomputed.length).toBe(first.current.stats.recomputed.length);
    const body = second.current.bodies.get('f2')!;
    expect(body.sessionId).toBe(kernel.sessionId);
    expect(body.sessionId).not.toBe(oldSession);
  });

  it('old tokens are never released into the new session', async () => {
    const kernel = new SwitchKernel();
    const regen = new Regenerator({ kernel, solver: new FakeSolver() });
    await regen.regenerate(sampleDocument(), { generation: 1 });
    const oldSession = kernel.sessionId;
    kernel.restart();
    await regen.regenerate(sampleDocument(), { generation: 2 });
    await regen.regenerate(setParamExpr(sampleDocument(), 'depth', '7 mm'), { generation: 3 });
    expect(kernel.released.filter((t) => t.startsWith(oldSession))).toEqual([]);
    assertNoLeak(kernel.inner, regen);
  });

  it('a session change in the middle of a run is retried on the new session, and the result is valid', async () => {
    const kernel = new SwitchKernel();
    let calls = 0;
    const original = kernel.run.bind(kernel);
    kernel.run = async (op, inputs, options) => {
      calls++;
      // The session restarts while the third operation is running; that result is stale.
      if (calls === 3) {
        const r = await original(op, inputs, options);
        kernel.restart();
        return r;
      }
      return original(op, inputs, options);
    };
    const regen = new Regenerator({ kernel, solver: new FakeSolver() });
    const run = await regen.regenerate(sampleDocument(), { generation: 1 });
    expect(run.current.status).toBe('ok');
    expect(run.current.bodies.get('f2')!.sessionId).toBe(kernel.sessionId);
    expect(kernel.released.filter((t) => !t.startsWith(kernel.sessionId))).toEqual([]);
    assertNoLeak(kernel.inner, regen);
  });
});

describe('regression 3: kernel failures are classified by name and code', () => {
  it('a foreign KernelError (another class, same name and code) fails only its feature and never rejects the run', async () => {
    const kernel = new FailingKernel(
      () => foreignKernelError('FAILED_OPERATION', 'FILLET_FAILED'),
      (op) => op.op === 'fillet',
    );
    const regen = new Regenerator({ kernel, solver: new FakeSolver() });
    const run = await regen.regenerate(sampleDocument(), { generation: 1 });
    expect(stateOf(run.current, 'f3')).toMatchObject({ state: 'error', code: 'KERNEL_FAILED', kernelCode: 'FAILED_OPERATION' });
    expect(run.current.bodies.has('f2')).toBe(false);
    expect(run.current.status).toBe('failed');
  });

  it('an unexpected exception (not a kernel failure) becomes that feature\'s INTERNAL error', async () => {
    const kernel = new FailingKernel(
      () => new TypeError('cannot read properties of undefined'),
      (op) => op.op === 'fillet',
    );
    const regen = new Regenerator({ kernel, solver: new FakeSolver() });
    const run = await regen.regenerate(sampleDocument(), { generation: 1 });
    expect(stateOf(run.current, 'f3')).toMatchObject({ state: 'error', code: 'INTERNAL' });
    expect(stateOf(run.current, 'f3')).toMatchObject({ message: expect.stringContaining('cannot read') });
  });

  it('an error with the right code but another name is not a kernel failure', async () => {
    const kernel = new FailingKernel(
      () => Object.assign(new Error('impostor'), { name: 'Error', code: 'FAILED_OPERATION' }),
      (op) => op.op === 'fillet',
    );
    const regen = new Regenerator({ kernel, solver: new FakeSolver() });
    const run = await regen.regenerate(sampleDocument(), { generation: 1 });
    expect(stateOf(run.current, 'f3')).toMatchObject({ state: 'error', code: 'INTERNAL' });
  });

  it('a worker crash and an unknown token are reported with their codes', async () => {
    for (const code of ['WORKER_CRASHED', 'UNKNOWN_TOKEN']) {
      const kernel = new FailingKernel(
        () => foreignKernelError(code),
        (op) => op.op === 'fillet',
      );
      const regen = new Regenerator({ kernel, solver: new FakeSolver() });
      const run = await regen.regenerate(sampleDocument(), { generation: 1 });
      expect(stateOf(run.current, 'f3')).toMatchObject({ state: 'error', kernelCode: code });
    }
  });
});

describe('regression 4: tokens are freed when an evaluation fails part way', () => {
  it('an extrude made before a failing boolean is released (foreign error)', async () => {
    const doc = sampleDocument();
    const joined: ModelDocument = {
      ...doc,
      features: doc.features.map((f) => (f.id === 'f5' ? ({ ...f, operation: 'join', target: 'f2' } as typeof f) : f)),
    };
    const kernel = new FailingKernel(
      () => foreignKernelError('FAILED_OPERATION'),
      (op) => op.op === 'boolean',
    );
    const regen = new Regenerator({ kernel, solver: new FakeSolver() });
    const run = await regen.regenerate(joined, { generation: 1 });
    expect(run.current.status).toBe('failed');
    assertNoLeak(kernel, regen);
  });

  it('a non-kernel exception thrown after tokens were made frees them too', async () => {
    const kernel = new FailingKernel(
      () => new RangeError('boom'),
      (op) => op.op === 'boolean',
    );
    const doc = sampleDocument();
    const joined: ModelDocument = {
      ...doc,
      features: doc.features.map((f) => (f.id === 'f5' ? ({ ...f, operation: 'join', target: 'f2' } as typeof f) : f)),
    };
    const regen = new Regenerator({ kernel, solver: new FakeSolver() });
    await regen.regenerate(joined, { generation: 1 });
    assertNoLeak(kernel, regen);
    expect(kernel.liveTokens()).toBeLessThan(4);
  });

  it('no tokens leak after 100 edits of parameters, suppression and rollback', async () => {
    const kernel = new FakeKernel();
    const regen = new Regenerator({ kernel, solver: new FakeSolver() });
    let doc = sampleDocument();
    for (let i = 0; i < 100; i++) {
      if (i % 3 === 0) doc = setParamExpr(doc, 'depth', `${5 + (i % 7)} mm`);
      else if (i % 3 === 1) doc = setParamExpr(doc, 'chamfer', `${1 + (i % 2)} mm`);
      else doc = { ...doc, rollbackFeatureId: i % 2 === 0 ? 'f3' : null };
      await regen.regenerate(doc, { generation: i + 1 });
    }
    assertNoLeak(kernel, regen);
    expect(regen.liveTokens).toBeLessThan(20);
  });
});

describe('regression 5: a failed release does not drop the rest', () => {
  it('every token is attempted even when one release throws, and the failure is counted', async () => {
    const attempted: string[] = [];
    const kernel: Pick<GeometryKernel, 'release'> = {
      release: async (token: ShapeToken) => {
        attempted.push(token);
        if (token === 'b') throw new Error('worker gone');
      },
    };
    const ledger = new TokenLedger();
    for (const t of ['a', 'b', 'c', 'd']) ledger.orphan(t);
    const result = await ledger.flush(kernel as GeometryKernel);
    expect(attempted).toEqual(['a', 'b', 'c', 'd']);
    expect(result.freed).toBe(3);
    expect(result.failed.map((f) => f.token)).toEqual(['b']);
    expect(ledger.pending).toBe(0);
  });

  it('the regenerator counts refused releases and keeps running', async () => {
    const kernel = new SwitchKernel();
    kernel.release = async () => {
      throw new Error('refused');
    };
    // A one-entry cache evicts on every change, so evictions release tokens to the refusing kernel.
    const regen = new Regenerator({ kernel, solver: new FakeSolver(), cacheLimit: 1 });
    await regen.regenerate(sampleDocument(), { generation: 1 });
    await regen.regenerate(setParamExpr(sampleDocument(), 'depth', '9 mm'), { generation: 2 });
    await regen.regenerate(setParamExpr(sampleDocument(), 'depth', '4 mm'), { generation: 3 });
    expect(regen.failedReleases).toBeGreaterThan(0);
  });
});

describe('regression 8: the cache bound', () => {
  it('the default cache holds at most 64 feature results', async () => {
    const regen = new Regenerator({ kernel: new FakeKernel(), solver: new FakeSolver() });
    for (let i = 0; i < 90; i++) {
      await regen.regenerate(setParamExpr(sampleDocument(), 'depth', `${5 + i * 0.1} mm`), { generation: i + 1 });
    }
    expect(regen.cacheSize).toBeLessThanOrEqual(64);
    expect(regen.cacheSize).toBeGreaterThan(0);
  });

  it('follows the size of a large design, so going back to what was there builds nothing', async () => {
    const small = sampleDocument();
    // Many copies of the sample side by side, each with its own ids: more steps than the least that is kept.
    const text = JSON.stringify(small.features);
    const ids = new RegExp(`\\b(${small.features.map((f) => f.id).join('|')})\\b`, 'g');
    const copies = Array.from({ length: 40 }, (_, i) => JSON.parse(text.replace(ids, `$1x${i}`)) as typeof small.features);
    const large = { ...small, features: copies.flat(), bodies: [], configurations: [], activeConfigurationId: null, rollbackFeatureId: null } as unknown as typeof small;
    expect(large.features.length).toBeGreaterThan(64);
    const regen = new Regenerator({ kernel: new FakeKernel(), solver: new FakeSolver() });
    const first = await regen.regenerate(large, { generation: 1 });
    expect(first.current.status).toBe('ok');
    const changed = await regen.regenerate(setParamExpr(large, 'depth', '9 mm'), { generation: 2 });
    expect(changed.current.stats.evaluated).toBeGreaterThan(64);
    // Only the first steps for once, as when somebody asks which step went wrong.
    await regen.regenerate({ ...large, features: large.features.slice(0, 6) }, { generation: 9 });
    const back = await regen.regenerate(large, { generation: 10 });
    expect(back.current.stats.evaluated).toBe(0);
    expect(back.current.stats.kernelCalls).toBe(0);
  });

  it('the limit is still configurable', async () => {
    const regen = new Regenerator({ kernel: new FakeKernel(), solver: new FakeSolver(), cacheLimit: 4 });
    for (let i = 0; i < 10; i++) {
      await regen.regenerate(setParamExpr(sampleDocument(), 'depth', `${5 + i} mm`), { generation: i + 1 });
    }
    expect(regen.cacheSize).toBeLessThanOrEqual(4);
  });

  it('an LRU cache evicts the least recently used entry and releases its value', () => {
    const evicted: string[] = [];
    const c = new LruCache<string, string>(2, (v) => evicted.push(v));
    c.set('a', 'A');
    c.set('b', 'B');
    c.get('a');
    c.set('c', 'C');
    expect(evicted).toEqual(['B']);
    expect(c.keys()).toEqual(['a', 'c']);
  });
});
