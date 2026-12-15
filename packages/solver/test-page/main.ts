// Runs the real solver worker in the page: solve, invalid input, and a driven drag on a 100-line chain.
// Results go to window.__solverReport and to the <pre> element, for the Playwright test to read.
import { createSolverClient, isSolverFailure, type MessageEndpoint } from '../src/client';
import type { DragFrame, Point2, SketchInput } from '../src/types';
import { chain, rectangle, sketch, pt } from '../test/fixtures';

interface Report {
  done: boolean;
  error?: string;
  rectangle?: { status: string; dof: number | null; residualMax: number; solved: boolean };
  chain?: { status: string; dof: number | null; residualMax: number; solved: boolean; totalMs: number };
  invalid?: { solved: boolean; status: string };
  drag?: { pinMode: string; frames: number; maxError: number; statuses: string[]; frameMs: number[] };
  timeout?: { reason: string; limitMs: number | null; message: string; afterSolved: boolean };
  killed?: { reason: string; elapsedMs: number; afterSolved: boolean };
}

const report: Report = { done: false };
const publish = (): void => {
  (window as unknown as { __solverReport: Report }).__solverReport = report;
  const pre = document.getElementById('report');
  if (pre) pre.textContent = JSON.stringify(report, null, 2);
};
publish();

// The worker is created on first use and recreated by the client after an error. `current` is the worker in use, so the
// test can stop it from outside, as a browser might.
let current: Worker | null = null;
const connect = (): MessageEndpoint => {
  const worker = new Worker(new URL('../src/worker/solver.worker.ts', import.meta.url), { type: 'module' });
  current = worker;
  const endpoint: MessageEndpoint = {
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage: (m: unknown) => worker.postMessage(m),
    terminate: () => worker.terminate(),
  };
  worker.onmessage = (ev: MessageEvent) => endpoint.onmessage?.({ data: ev.data });
  worker.onerror = (ev: ErrorEvent) => endpoint.onerror?.({ message: ev.message });
  worker.onmessageerror = (ev: MessageEvent) => endpoint.onmessageerror?.(ev);
  return endpoint;
};

const client = createSolverClient(connect);

async function run(): Promise<void> {
  const rect = await client.solve(rectangle(40, 25));
  report.rectangle = { status: rect.status, dof: rect.dof, residualMax: rect.residualMax, solved: rect.solved };

  const big: SketchInput = chain(100, true, 1);
  const t0 = performance.now();
  const c = await client.solve(big);
  report.chain = { status: c.status, dof: c.dof, residualMax: c.residualMax, solved: c.solved, totalMs: performance.now() - t0 };

  const bad = sketch([pt('A', 0, 0), pt('A', 1, 1)], []);
  const inv = await client.solve(bad);
  report.invalid = { solved: inv.solved, status: inv.status };

  // Drag p50 of an under-constrained 100-line chain along a short path, from its solved position.
  const free = chain(100, false, 1);
  const solved = await client.solve(free);
  const grab: Point2 = solved.points.p50!;
  const began = await client.drag.begin(free, { kind: 'point', point: 'p50' }, grab);
  if (!began.ok) throw new Error('drag refused');
  let maxError = 0;
  const statuses: string[] = [];
  const frameMs: number[] = [];
  const pointers: Point2[] = [];
  for (let i = 1; i <= 20; i++) {
    const p = { x: grab.x + 0.4 * i, y: grab.y + 0.2 * i };
    pointers.push(p);
    const r = await client.drag.move(p);
    if (r.kind !== 'applied') throw new Error(`move ${i} was ${r.kind}`);
    const f: DragFrame = r.frame;
    statuses.push(f.status);
    frameMs.push(f.ms);
    const q = f.points.p50!;
    maxError = Math.max(maxError, Math.hypot(q.x - p.x, q.y - p.y));
  }
  await client.drag.end();
  report.drag = { pinMode: began.pinMode, frames: statuses.length, maxError, statuses, frameMs };

  // A solve past its limit: a typed failure, the worker restarted, and the next solve answered.
  try {
    await client.solve(chain(300, true, 1), undefined, { timeoutMs: 1 });
    report.timeout = { reason: 'answered', limitMs: null, message: '', afterSolved: false };
  } catch (e) {
    const f = isSolverFailure(e) ? e : null;
    const after = await client.solve(rectangle(40, 25));
    report.timeout = { reason: f?.reason ?? 'other', limitMs: f?.limitMs ?? null, message: e instanceof Error ? e.message : String(e), afterSolved: after.solved };
  }

  // A worker stopped from outside while a solve is in flight: the solve fails with a typed reason, and does not hang.
  const killAt = performance.now();
  const pending = client.solve(chain(300, true, 1));
  setTimeout(() => current?.terminate(), 30);
  try {
    await pending;
    report.killed = { reason: 'answered', elapsedMs: performance.now() - killAt, afterSolved: false };
  } catch (e) {
    const elapsedMs = performance.now() - killAt;
    const after = await client.solve(rectangle(40, 25));
    report.killed = { reason: isSolverFailure(e) ? e.reason : 'other', elapsedMs, afterSolved: after.solved };
  }
  report.done = true;
}

run()
  .catch((e: unknown) => {
    report.error = e instanceof Error ? e.message : String(e);
    report.done = true;
  })
  .finally(() => {
    publish();
  });
