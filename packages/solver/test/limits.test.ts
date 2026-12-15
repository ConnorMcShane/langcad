// Time limits, restarts, crashes and cancellation of the solver client, with the real planegcs in Node. A worker is
// replaced by an in-process endpoint around the same SolverHost, so a restart really loads a new endpoint, and a
// planegcs call really runs to completion (it cannot be interrupted, as in the browser).

import { describe, expect, test } from 'vitest';
import { createSolverClient, isSolverFailure, type MessageEndpoint, type SolverFailureReason } from '../src/client';
import { SolverHost } from '../src/host';
import { loadPlanegcs } from '../src/planegcs';
import { solveSketch } from '../src/solve';
import type { SolveResult } from '../src/types';
import { chain, rectangle, sketch, pt } from './fixtures';
import { inProcess, silent, type TestEndpoint } from './endpoints';

const modP = loadPlanegcs();

/** Client whose connect creates endpoints by `make`, recording each one. */
function clientWith(make: (index: number) => MessageEndpoint, options: { ackTimeoutMs?: number; timeoutMs?: number } = {}) {
  const made: MessageEndpoint[] = [];
  const client = createSolverClient(() => {
    const ep = make(made.length);
    made.push(ep);
    return ep;
  }, options);
  return { client, made };
}

/** Rejection reason of a promise that must reject with a SolverFailure. */
async function failureOf(p: Promise<unknown>): Promise<{ reason: SolverFailureReason; limitMs: number | null; message: string }> {
  try {
    await p;
  } catch (e) {
    if (!isSolverFailure(e)) throw new Error(`expected a SolverFailure, got ${String(e)}`);
    return { reason: e.reason, limitMs: e.limitMs, message: e.message };
  }
  throw new Error('expected the request to fail, but it was answered');
}

describe('time limits and restarts (real planegcs)', () => {
  test('a request that runs past its limit fails as TIMED_OUT, the worker is restarted, and the request queued behind it is answered', async () => {
    const mod = await modP;
    const host = new SolverHost(async () => mod);
    const { client, made } = clientWith(() => inProcess(host));
    const slow = client.solve(chain(300, true, 1), undefined, { timeoutMs: 1 });
    const quick = client.solve(rectangle(40, 25));
    const failed = await failureOf(slow);
    expect(failed.reason).toBe('TIMED_OUT');
    expect(failed.limitMs).toBe(1);
    expect(failed.message).toMatch(/stopped and restarted/);
    // It did not answer in time. That is true whether it was slow or was stopped from outside, so the words do not claim it ran long.
    expect(failed.message).toMatch(/did not answer within 1 ms/);
    expect(failed.message).not.toMatch(/ran for more than/);
    const answered: SolveResult = await quick;
    expect(answered.solved).toBe(true);
    expect(answered.status).toBe('fully');
    expect(made.length).toBe(2);
    client.dispose();
  });

  test('time spent waiting behind another request does not count against this request', async () => {
    const mod = await modP;
    const s = chain(400, true, 1);
    const started = performance.now();
    solveSketch(mod, s);
    const longMs = performance.now() - started;
    // The first request runs for longer than the second one's limit, so the second one waits longer than its limit.
    expect(longMs).toBeGreaterThan(200);
    const host = new SolverHost(async () => mod);
    // A suggestion, not a solve: a newer solve would make the older one superseded (latest-wins), which is not this case.
    const { client, made } = clientWith(() => inProcess(host), { timeoutMs: 100 });
    const first = client.solve(s, undefined, { timeoutMs: 10_000 });
    const second = client.suggest(rectangle(40, 25), 'L0', { distance: 0.1, angle: 0.01 });
    const [a, b] = await Promise.all([first, second]);
    expect(a.solved).toBe(true);
    expect(Array.isArray(b)).toBe(true);
    expect(made.length).toBe(1);
    client.dispose();
  });

  test('a worker that never starts the request fails it as NOT_STARTED and the request behind it is answered by the next worker', async () => {
    const mod = await modP;
    const host = new SolverHost(async () => mod);
    const { client, made } = clientWith((i) => (i === 0 ? silent() : inProcess(host)), { ackTimeoutMs: 50 });
    const first = client.solve(rectangle(40, 25));
    const second = client.solve(chain(5, true, 0.5));
    const failed = await failureOf(first);
    expect(failed.reason).toBe('NOT_STARTED');
    expect(failed.limitMs).toBe(50);
    const answered = await second;
    expect(answered.solved).toBe(true);
    expect(made.length).toBe(2);
    expect((made[0] as ReturnType<typeof silent>).terminated).toBe(true);
    client.dispose();
  });

  test('a worker that cannot be created fails the request at once, without hanging', async () => {
    const { client } = clientWith(() => {
      throw new Error('the worker script could not be loaded');
    });
    const failed = await failureOf(client.solve(rectangle(40, 25)));
    expect(failed.reason).toBe('WORKER_FAILED');
    expect(failed.message).toMatch(/could not be loaded/);
    client.dispose();
  });
});

describe('crashes (real planegcs)', () => {
  test('a worker error fails the running request, and the queued request is answered by a new worker', async () => {
    const mod = await modP;
    const host = new SolverHost(async () => mod);
    const { client, made } = clientWith(() => inProcess(host));
    const running = client.solve(rectangle(40, 25));
    const queued = client.solve(chain(10, true, 1));
    (made[0] as TestEndpoint).crash('out of memory');
    const failed = await failureOf(running);
    expect(failed.reason).toBe('WORKER_FAILED');
    expect(failed.message).toMatch(/out of memory/);
    expect((await queued).solved).toBe(true);
    expect(made.length).toBe(2);
    client.dispose();
  });

  test('a message that cannot be sent fails only that request, and the worker keeps running', async () => {
    const mod = await modP;
    const host = new SolverHost(async () => mod);
    let refuse = true;
    const { client, made } = clientWith(() => {
      const ep = inProcess(host);
      const post = ep.postMessage.bind(ep);
      ep.postMessage = (m: unknown) => {
        if (refuse) {
          refuse = false;
          throw new Error('a value cannot be copied');
        }
        post(m);
      };
      return ep;
    });
    const failed = await failureOf(client.solve(rectangle(40, 25)));
    expect(failed.reason).toBe('WORKER_FAILED');
    expect(failed.message).toMatch(/could not be sent/);
    expect((await client.solve(rectangle(40, 25))).solved).toBe(true);
    expect(made.length).toBe(1);
    client.dispose();
  });
});

describe('cancellation (real planegcs)', () => {
  test('cancelling a running solve fails it at once as CANCELLED, and the next solve runs on a fresh worker', async () => {
    const mod = await modP;
    const host = new SolverHost(async () => mod);
    const { client, made } = clientWith(() => inProcess(host));
    const controller = new AbortController();
    const cancelled = client.solve(chain(300, true, 1), undefined, { signal: controller.signal });
    controller.abort();
    const failed = await failureOf(cancelled);
    expect(failed.reason).toBe('CANCELLED');
    expect((await client.solve(rectangle(40, 25))).solved).toBe(true);
    expect(made.length).toBe(2);
    client.dispose();
  });

  test('cancelling a queued solve leaves the solve running ahead of it alone', async () => {
    const mod = await modP;
    const host = new SolverHost(async () => mod);
    const { client } = clientWith(() => inProcess(host));
    const running = client.solve(chain(60, true, 1));
    const controller = new AbortController();
    const queued = client.solve(rectangle(40, 25), undefined, { signal: controller.signal });
    controller.abort();
    expect((await failureOf(queued)).reason).toBe('CANCELLED');
    expect((await running).solved).toBe(true);
    client.dispose();
  });

  test('a solve whose signal is already aborted is refused without starting a worker', async () => {
    const { client, made } = clientWith(() => {
      throw new Error('must not be called');
    });
    const controller = new AbortController();
    controller.abort();
    expect((await failureOf(client.solve(rectangle(40, 25), undefined, { signal: controller.signal }))).reason).toBe('CANCELLED');
    expect(made.length).toBe(0);
    client.dispose();
  });
});

describe('shutdown and repeatability (real planegcs)', () => {
  test('dispose fails every pending request as DISPOSED and stops the worker', async () => {
    const mod = await modP;
    const host = new SolverHost(async () => mod);
    const made: TestEndpoint[] = [];
    const client = createSolverClient(() => {
      const ep = inProcess(host);
      made.push(ep);
      return ep;
    });
    const a = client.solve(chain(60, true, 1));
    const b = client.solve(rectangle(40, 25));
    client.dispose();
    expect((await failureOf(a)).reason).toBe('DISPOSED');
    expect((await failureOf(b)).reason).toBe('DISPOSED');
    expect(made[0]!.onmessage).toBeNull();
  });

  test('the same sketch solved 50 times through the client gives identical coordinates every time', async () => {
    const mod = await modP;
    const client = createSolverClient(() => inProcess(new SolverHost(async () => mod)));
    const s = chain(100, true, 1);
    const first = await client.solve(s);
    expect(first.solved).toBe(true);
    for (let i = 0; i < 49; i++) {
      const again = await client.solve(s);
      expect(again.points).toEqual(first.points);
      expect(again.radii).toEqual(first.radii);
    }
    client.dispose();
  });

  test('a sketch that is already satisfied returns its stored coordinates unchanged', async () => {
    const mod = await modP;
    const client = createSolverClient(() => inProcess(new SolverHost(async () => mod)));
    const s = sketch([pt('A', 0, 0), pt('B', 40, 0)], []);
    const r = await client.solve(s);
    expect(r.points.A).toEqual({ x: 0, y: 0 });
    expect(r.points.B).toEqual({ x: 40, y: 0 });
    client.dispose();
  });
});
