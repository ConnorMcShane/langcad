import { describe, expect, it } from 'vitest';
import { AutosaveController, bindPageLifecycle, type AutosaveSink, type AutosaveState } from '../src/autosave';
import { failure, ok, type Outcome } from '../src/result';
import { FakeClock } from '../src/testing';
import { FakeSource, settle } from './helpers';

/** Records every write. By default each write succeeds at once. `hold` keeps writes pending until release. */
class RecordingSink implements AutosaveSink {
  readonly writes: { revision: number; text: string; at: number }[] = [];
  next: Outcome<void> | null = null;
  hold = false;
  private waiting: ((o: Outcome<void>) => void)[] = [];
  private inFlight = 0;
  maxInFlight = 0;

  constructor(private readonly clock: FakeClock) {}

  write(revision: number, text: string): Promise<Outcome<void>> {
    this.writes.push({ revision, text, at: this.clock.now() });
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    const outcome = this.next ?? ok(undefined);
    this.next = null;
    const done = (o: Outcome<void>) => {
      this.inFlight--;
      return o;
    };
    if (!this.hold) return Promise.resolve(done(outcome));
    return new Promise((resolve) => this.waiting.push((o) => resolve(done(o))));
  }

  /** Completes every held write with the given outcome. */
  releaseAll(o: Outcome<void> = ok(undefined)): void {
    const list = this.waiting;
    this.waiting = [];
    for (const resolve of list) resolve(o);
  }
}

function setup(options: { startSaved?: boolean; debounceMs?: number; maxDelayMs?: number; revisionBase?: number; retry?: { baseMs: number; maxMs: number; maxAttempts: number } } = {}) {
  const clock = new FakeClock();
  const source = new FakeSource();
  const sink = new RecordingSink(clock);
  const states: AutosaveState[] = [];
  const controller = new AutosaveController({
    source,
    sink,
    clock,
    revisionBase: options.revisionBase ?? 0,
    startSaved: options.startSaved,
    debounceMs: options.debounceMs ?? 500,
    maxDelayMs: options.maxDelayMs ?? 3000,
    retry: options.retry,
  });
  controller.subscribe((s) => states.push(s));
  controller.start();
  return { clock, source, sink, controller, states };
}

describe('autosave controller', () => {
  it('waits for the debounce, then writes once with the latest content', async () => {
    const { clock, source, sink, controller } = setup();
    source.change('a');
    clock.advance(499);
    await settle();
    expect(sink.writes).toHaveLength(0);
    clock.advance(1);
    await settle();
    expect(sink.writes.map((w) => [w.at, w.revision])).toEqual([[500, 1]]);
    expect(sink.writes[0]!.text).toContain('"content":"a"');
    expect(controller.current.status).toBe('saved');
  });

  it('coalesces a burst of changes into one write of the latest state', async () => {
    const { clock, source, sink } = setup();
    source.change('a');
    clock.advance(500);
    source.change('b');
    clock.advance(500);
    source.change('c');
    clock.advance(1500);
    await settle();
    expect(sink.writes).toHaveLength(1);
    expect(sink.writes[0]!.text).toContain('"content":"c"');
    expect(sink.writes[0]!.revision).toBe(3);
  });

  it('never lets the debounce push a save past the maximum delay', async () => {
    const { clock, source, sink } = setup();
    source.change('start');
    for (let t = 0; t < 10_000; t += 500) {
      clock.advance(500);
      source.change(`edit at ${t + 500}`);
    }
    await settle();
    expect(sink.writes.map((w) => w.at)).toEqual([10_000]);
  });

  it('publishes unsaved, then saving, then saved, with the stored revision', async () => {
    const { clock, source, sink, controller, states } = setup({ revisionBase: 100 });
    source.change('a');
    expect(controller.current).toMatchObject({ status: 'unsaved', revision: 101 });
    clock.advance(1500);
    await settle();
    expect(states.map((s) => s.status)).toEqual(['unsaved', 'saving', 'saved']);
    expect(states[1]).toMatchObject({ status: 'saving', revision: 101 });
    expect(sink.writes[0]!.revision).toBe(101);
  });

  it('never overlaps saves: a change during a slow write waits for it to finish', async () => {
    const { clock, source, sink, controller } = setup();
    sink.hold = true;
    source.change('a');
    clock.advance(1500);
    await settle();
    expect(sink.writes.map((w) => w.revision)).toEqual([1]);
    source.change('b');
    clock.advance(5000);
    await settle();
    // The second save must not start while the first is still in flight.
    expect(sink.writes.map((w) => w.revision)).toEqual([1]);
    sink.releaseAll();
    await settle();
    // The first save finished, the source was dirty, so the second starts at once and is held now.
    expect(sink.writes.map((w) => w.revision)).toEqual([1, 2]);
    expect(controller.current.status).toBe('saving');
    sink.releaseAll();
    await settle();
    sink.hold = false;
    expect(sink.maxInFlight).toBe(1);
    expect(controller.current.status).toBe('saved');
  });

  it('retries a retryable failure with exponential backoff, then gives up and says so', async () => {
    const { clock, source, sink, controller } = setup({ retry: { baseMs: 1000, maxMs: 30_000, maxAttempts: 4 } });
    sink.next = failure('UNKNOWN', 'disk hiccup', true);
    source.change('a');
    clock.advance(1500);
    await settle();
    sink.next = failure('UNKNOWN', 'disk hiccup', true);
    clock.advance(999);
    await settle();
    expect(sink.writes).toHaveLength(1);
    clock.advance(1);
    await settle();
    expect(sink.writes.map((w) => w.at)).toEqual([1500, 2500]);
    sink.next = failure('UNKNOWN', 'disk hiccup', true);
    clock.advance(2000);
    await settle();
    expect(sink.writes.map((w) => w.at)).toEqual([1500, 2500, 4500]);
    sink.next = failure('UNKNOWN', 'disk hiccup', true);
    clock.advance(4000);
    await settle();
    expect(sink.writes.map((w) => w.at)).toEqual([1500, 2500, 4500, 8500]);
    expect(controller.current).toMatchObject({ status: 'failed', attempts: 4, nextRetryAt: null });
    clock.advance(60_000);
    await settle();
    expect(sink.writes).toHaveLength(4);
  });

  it('does not retry a failure that cannot be fixed by waiting, and recovers on the next change', async () => {
    const { clock, source, sink, controller } = setup();
    sink.next = failure('QUOTA_EXCEEDED', 'full', false);
    source.change('a');
    clock.advance(1500);
    await settle();
    expect(controller.current).toMatchObject({ status: 'failed', nextRetryAt: null });
    expect(controller.current.status === 'failed' && controller.current.reason.code).toBe('QUOTA_EXCEEDED');
    clock.advance(60_000);
    await settle();
    expect(sink.writes).toHaveLength(1);
    source.change('b');
    clock.advance(1500);
    await settle();
    expect(sink.writes).toHaveLength(2);
    expect(controller.current.status).toBe('saved');
  });

  it('flush writes now, cancels the pending debounce, and returns the state', async () => {
    const { clock, source, sink, controller } = setup();
    source.change('a');
    const state = await controller.flush();
    expect(state.status).toBe('saved');
    expect(sink.writes.map((w) => w.at)).toEqual([0]);
    clock.advance(10_000);
    await settle();
    expect(sink.writes).toHaveLength(1);
  });

  it('flush on a clean document writes nothing', async () => {
    const { sink, controller, clock } = setup({ startSaved: true });
    expect(controller.current.status).toBe('saved');
    await controller.flush();
    clock.advance(10_000);
    await settle();
    expect(sink.writes).toHaveLength(0);
  });

  it('a clean start writes nothing until the document changes', async () => {
    const { clock, source, sink, controller } = setup({ startSaved: true });
    clock.advance(20_000);
    await settle();
    expect(sink.writes).toHaveLength(0);
    source.change('a');
    clock.advance(1500);
    await settle();
    expect(sink.writes).toHaveLength(1);
    expect(controller.current.status).toBe('saved');
  });

  it('flushes when the page is hidden, and not when it is shown', async () => {
    const { source, sink, controller } = setup();
    source.change('a');
    controller.notifyVisibility(false);
    await settle();
    expect(sink.writes).toHaveLength(0);
    controller.notifyVisibility(true);
    await settle();
    expect(sink.writes).toHaveLength(1);
  });

  it('hiding the page flushes to IndexedDB; leaving writes the journal synchronously and does not wait; unbinding removes all', async () => {
    const clock = new FakeClock();
    const source = new FakeSource();
    const sink = { writes: [] as { at: number; revision: number; text: string }[], write: async () => ok(undefined) };
    const journalWrites: { revision: number; text: string }[] = [];
    const store = { writes: [] as number[] };
    const controller = new AutosaveController({
      source,
      clock,
      revisionBase: 0,
      sink: {
        write: async (revision, text) => {
          store.writes.push(revision);
          sink.writes.push({ at: clock.now(), revision, text });
          return ok(undefined);
        },
      },
      journal: (revision, text) => {
        journalWrites.push({ revision, text });
        return 'written';
      },
      debounceMs: 60_000,
      maxDelayMs: 60_000,
    });
    controller.start();
    const docListeners = new Map<string, () => void>();
    const winListeners = new Map<string, () => void>();
    const doc = {
      visibilityState: 'visible' as string,
      addEventListener: (t: string, fn: () => void) => docListeners.set(t, fn),
      removeEventListener: (t: string) => docListeners.delete(t),
    };
    const win = {
      addEventListener: (t: string, fn: () => void) => winListeners.set(t, fn),
      removeEventListener: (t: string) => winListeners.delete(t),
    };
    const unbind = bindPageLifecycle(controller, doc as unknown as Document, win as unknown as Window);
    source.change('a');
    doc.visibilityState = 'hidden';
    docListeners.get('visibilitychange')!();
    await settle();
    expect(store.writes).toEqual([1]);
    source.change('b');
    expect(controller.exitRisk()).toBe('unprotected');
    winListeners.get('pagehide')!();
    expect(journalWrites.map((j) => j.revision)).toEqual([2]);
    expect(controller.exitRisk()).toBe('journaled');
    expect(store.writes).toEqual([1]);
    unbind();
    expect(docListeners.size + winListeners.size).toBe(0);
  });

  it('an explicit save runs in the queue and marks the source saved, so no redundant autosave follows', async () => {
    const { clock, source, sink, controller } = setup();
    source.change('a');
    const explicit: number[] = [];
    const result = await controller.saveExplicitly(async (revision) => {
      explicit.push(revision);
      return ok(undefined);
    });
    expect(result.ok).toBe(true);
    expect(explicit).toEqual([1]);
    expect(controller.current.status).toBe('saved');
    clock.advance(10_000);
    await settle();
    expect(sink.writes).toHaveLength(0);
  });

  it('a failed explicit save leaves the source unsaved, and the autosave still runs', async () => {
    const { clock, source, sink, controller } = setup();
    source.change('a');
    const result = await controller.saveExplicitly(async () => failure('UNKNOWN', 'nope', false));
    expect(result.ok).toBe(false);
    clock.advance(1500);
    await settle();
    expect(sink.writes).toHaveLength(1);
  });

  it('dispose stops timers and writes; a later change is ignored', async () => {
    const { clock, source, sink, controller } = setup();
    source.change('a');
    await controller.dispose();
    clock.advance(20_000);
    source.change('b');
    clock.advance(20_000);
    await settle();
    expect(sink.writes).toHaveLength(0);
    expect(clock.pending()).toBe(0);
  });
});
