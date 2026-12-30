import { describe, expect, it, vi } from 'vitest';
import type { Built } from '@cad/engine';
import { draftBuilder, type DraftAnswer, type DraftRequest, type DraftWorker } from './draft-build';

/** A worker that answers with what `reply` gives for each message. */
function fake(reply: (r: DraftRequest) => DraftAnswer | undefined) {
  const got: DraftRequest[] = [];
  const w: DraftWorker & { got: DraftRequest[]; stopped: number } = {
    onmessage: null, onerror: null, got, stopped: 0,
    postMessage(m) {
      got.push(m);
      const a = reply(m);
      if (a) queueMicrotask(() => this.onmessage?.({ data: a } as MessageEvent<DraftAnswer>));
    },
    terminate() { this.stopped++; },
  };
  return w;
}
const built = (name: string): DraftAnswer => ({ kind: 'built', built: { name } as unknown as Built });

describe('building drafts in a worker', () => {
  it('keeps one worker for draft after draft, one at a time, and stops it when nothing comes for a while', async () => {
    vi.useFakeTimers();
    const w = fake((r) => (r.kind === 'build' ? built(r.source) : undefined));
    const start = vi.fn(() => w);
    const build = draftBuilder(start, async () => undefined, 1000);
    expect(await Promise.all([build('a'), build('b')])).toEqual([{ name: 'a' }, { name: 'b' }]);
    expect(start).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(999);
    expect(w.stopped).toBe(0);
    vi.advanceTimersByTime(1);
    expect(w.stopped).toBe(1);
    await build('c');
    expect(start).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('gives the worker the files it asks for, and says when there is none', async () => {
    const files = new Map([['x', Uint8Array.of(7)]]);
    const w = fake((r) => (r.kind === 'build' ? { kind: 'file', question: 1, sha256: r.source } : built(r.bytes ? 'found' : 'none')));
    const build = draftBuilder(() => w, async (s) => files.get(s));
    expect(await build('x')).toEqual({ name: 'found' });
    expect(await build('y')).toEqual({ name: 'none' });
  });

  it('starts a new worker after one that failed', async () => {
    let n = 0;
    const made: ReturnType<typeof fake>[] = [];
    const build = draftBuilder(() => {
      const w = fake(() => (n++ === 0 ? { kind: 'failed', message: 'out of memory' } : built('ok')));
      made.push(w);
      return w;
    }, async () => undefined);
    await expect(build('a')).rejects.toThrow('out of memory');
    expect(made[0]!.stopped).toBe(1);
    expect(await build('b')).toEqual({ name: 'ok' });
    expect(made).toHaveLength(2);
  });
});
