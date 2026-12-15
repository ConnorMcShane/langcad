import { describe, expect, it } from 'vitest';
import { boxWithHole } from '../../../dev/fixtures/box-hole';
import { buildPickIndexData } from './bvh-index';
import { createPickIndexBuilder, SupersededError } from './pick-index-builder';
import type { PickIndexRequest } from './pick-index.worker';

type Listener = (event: unknown) => void;

/**
 * A worker stand-in. It runs the real BVH build for each request, but only when
 * `flush` is called, so tests control the order of replies and can cause errors.
 */
class FakeWorker {
  static created: FakeWorker[] = [];
  readonly listeners = new Map<string, Set<Listener>>();
  readonly posted: unknown[] = [];
  readonly queue: PickIndexRequest[] = [];
  terminated = false;

  constructor() {
    FakeWorker.created.push(this);
  }

  addEventListener(type: string, fn: Listener): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }

  removeEventListener(type: string, fn: Listener): void {
    this.listeners.get(type)?.delete(fn);
  }

  postMessage(message: unknown): void {
    this.posted.push(message);
    if (typeof message === 'object' && message !== null && 'cancel' in message) {
      const id = (message as { cancel: number }).cancel;
      const queued = this.queue.find((r) => r.id === id);
      if (queued) queued.id = -queued.id; // mark: answered as superseded
      return;
    }
    this.queue.push(message as PickIndexRequest);
  }

  terminate(): void {
    this.terminated = true;
  }

  /** Answers every queued request, in order. Cancelled requests get the superseded failure. */
  flush(): void {
    const items = this.queue.splice(0);
    for (const req of items) {
      if (req.id < 0) {
        this.emit('message', { data: { id: -req.id, ok: false, message: 'superseded' } });
        continue;
      }
      const data = buildPickIndexData(req.positions, req.indices);
      this.emit('message', { data: { id: req.id, ok: true, data } });
    }
  }

  fail(message: string): void {
    this.emit('error', { message });
  }

  private emit(type: string, event: unknown): void {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn(event);
  }
}

const box = boxWithHole();
const factory = () => new FakeWorker() as unknown as Worker;

describe('pick index builder (worker)', () => {
  it('resolves a build with the index the worker produced', async () => {
    FakeWorker.created = [];
    const builder = createPickIndexBuilder({ createWorker: factory, useWorker: true });
    const promise = builder.build('box', box.positions, box.indices);
    FakeWorker.created[0]!.flush();
    const data = await promise;
    expect(data.roots.length).toBeGreaterThan(0);
    builder.dispose();
  });

  it('rejects the pending builds when the worker fails, then starts a fresh worker for the next build', async () => {
    FakeWorker.created = [];
    const builder = createPickIndexBuilder({ createWorker: factory, useWorker: true });
    const first = builder.build('box', box.positions, box.indices);
    FakeWorker.created[0]!.fail('boom');
    await expect(first).rejects.toThrow('boom');
    expect(FakeWorker.created[0]!.terminated).toBe(true);

    const second = builder.build('box', box.positions, box.indices);
    expect(FakeWorker.created).toHaveLength(2);
    FakeWorker.created[1]!.flush();
    await expect(second).resolves.toBeDefined();
    builder.dispose();
  });

  it('rejects cleanly when the restarted worker fails too, without starting another', async () => {
    FakeWorker.created = [];
    const builder = createPickIndexBuilder({ createWorker: factory, useWorker: true });
    const first = builder.build('box', box.positions, box.indices);
    FakeWorker.created[0]!.fail('first');
    await expect(first).rejects.toThrow('first');

    const second = builder.build('box', box.positions, box.indices);
    FakeWorker.created[1]!.fail('second');
    await expect(second).rejects.toThrow('second');
    expect(FakeWorker.created).toHaveLength(2);
    builder.dispose();
  });

  it('supersedes a queued build for the same body, and cancels it in the worker', async () => {
    FakeWorker.created = [];
    const builder = createPickIndexBuilder({ createWorker: factory, useWorker: true });
    const stale = builder.build('box', box.positions, box.indices);
    const fresh = builder.build('box', box.positions, box.indices);
    await expect(stale).rejects.toBeInstanceOf(SupersededError);
    const worker = FakeWorker.created[0]!;
    expect(worker.posted.some((m) => typeof m === 'object' && m !== null && 'cancel' in m)).toBe(true);
    worker.flush();
    await expect(fresh).resolves.toBeDefined();
    builder.dispose();
  });

  it('does not supersede builds for different bodies', async () => {
    FakeWorker.created = [];
    const builder = createPickIndexBuilder({ createWorker: factory, useWorker: true });
    const a = builder.build('a', box.positions, box.indices);
    const b = builder.build('b', box.positions, box.indices);
    FakeWorker.created[0]!.flush();
    await expect(a).resolves.toBeDefined();
    await expect(b).resolves.toBeDefined();
    builder.dispose();
  });

  it('rejects builds still pending when disposed', async () => {
    FakeWorker.created = [];
    const builder = createPickIndexBuilder({ createWorker: factory, useWorker: true });
    const pending = builder.build('box', box.positions, box.indices);
    builder.dispose();
    await expect(pending).rejects.toThrow('disposed');
    expect(FakeWorker.created[0]!.terminated).toBe(true);
  });
});

describe('pick index builder (synchronous fallback)', () => {
  it('builds on the calling thread when workers are not used', async () => {
    const builder = createPickIndexBuilder({ useWorker: false });
    expect(builder.usesWorker).toBe(false);
    const data = await builder.build('box', box.positions, box.indices);
    expect(data.roots.length).toBeGreaterThan(0);
  });
});
