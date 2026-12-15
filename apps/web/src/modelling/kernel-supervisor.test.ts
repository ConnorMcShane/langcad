import { describe, expect, it } from 'vitest';
import { KernelSupervisor, type RealWorker, type WorkerEvent } from './kernel-supervisor';

class FakeReal implements RealWorker {
  terminated = 0;
  posted: unknown[] = [];
  private errors: ((e: WorkerEvent) => void)[] = [];
  private messages: ((e: WorkerEvent) => void)[] = [];
  postMessage(m: unknown): void {
    this.posted.push(m);
  }
  terminate(): void {
    this.terminated++;
  }
  addEventListener(type: 'message' | 'error', l: (e: WorkerEvent) => void): void {
    if (type === 'error') this.errors.push(l);
    else this.messages.push(l);
  }
  emitError(message: string): void {
    for (const l of this.errors) l({ message });
  }
  emitMessage(data: unknown): void {
    for (const l of this.messages) l({ data });
  }
}

describe('KernelSupervisor', () => {
  it('starts a worker through the factory, and forwards messages both ways', () => {
    const reals: FakeReal[] = [];
    const sup = new KernelSupervisor(() => {
      const r = new FakeReal();
      reals.push(r);
      return r;
    });
    const w = sup.start();
    w.postMessage({ type: 'request' });
    expect(reals[0]!.posted).toEqual([{ type: 'request' }]);
    let got: unknown = null;
    w.addEventListener('message', (e) => (got = e.data));
    reals[0]!.emitMessage('pong');
    expect(got).toBe('pong');
    expect(sup.starts).toBe(1);
  });

  it('restart stops the running worker at once and reports the reason as an error to its listeners', () => {
    const reals: FakeReal[] = [];
    const sup = new KernelSupervisor(() => {
      const r = new FakeReal();
      reals.push(r);
      return r;
    });
    const w = sup.start();
    const reasons: string[] = [];
    w.addEventListener('error', (e) => reasons.push(e.message ?? ''));
    expect(sup.restart('cancelled by the user')).toBe(true);
    expect(reals[0]!.terminated).toBe(1);
    expect(reasons).toEqual(['cancelled by the user']);
    expect(w.stopped).toBe(true);
    // A stopped worker takes no more messages, and stopping it twice does nothing.
    w.postMessage('late');
    expect(reals[0]!.posted).toEqual([]);
    w.terminate();
    expect(reals[0]!.terminated).toBe(1);
  });

  it('restart with no running worker says nothing was stopped; the next start is a new worker', () => {
    const reals: FakeReal[] = [];
    const sup = new KernelSupervisor(() => {
      const r = new FakeReal();
      reals.push(r);
      return r;
    });
    expect(sup.restart('nothing')).toBe(false);
    sup.start();
    expect(sup.restart('cancelled')).toBe(true);
    expect(sup.restart('again')).toBe(false);
    sup.start();
    expect(sup.starts).toBe(2);
    expect(reals.length).toBe(2);
  });
});
