// Disposal under GC pressure, and running the kernel off the main thread.
// Node worker_threads stands in for a browser Web Worker here: each thread has its own
// WASM instance and heap, which is the property that matters for the worker design.
// Browser Worker behaviour is NOT exercised by this script.
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { record } from './lib.mjs';

const SEC = 'disposal-worker';

if (!isMainThread) {
  // Worker body: init the kernel in this thread and run the reference cut.
  const { init, box, cylinder, cut, measureVolume, getDisposalStats } = await import('brepjs');
  await init();
  const t0 = performance.now();
  const s = cut(box(40, 20, 10), cylinder(5, 30, { at: [20, 10, -5] }));
  const vol = s.ok ? measureVolume(s.value).value : null;
  parentPort.postMessage({ vol, ms: performance.now() - t0, stats: getDisposalStats() });
} else {
  await main();
}

async function main() {
  const { init, box, measureVolume, getDisposalStats, resetDisposalStats } = await import('brepjs');
  await init();

  // 1. Unreferenced handles without delete(): does the FinalizationRegistry safety net reclaim them?
  //    Expected by the brepjs design; observed here: it does not (see 06-finalizer-repro.mjs for the
  //    cause). Recorded as a defect, so pass=false when nothing is reclaimed.
  resetDisposalStats();
  const probeRefs = [];
  (function makeGarbage() {
    for (let i = 0; i < 200; i++) probeRefs.push(new WeakRef(box(10 + (i % 7), 10, 10)));
  })();
  for (let k = 0; k < 10 && globalThis.gc; k++) {
    globalThis.gc();
    await new Promise((r) => setTimeout(r, 60));
  }
  const alive = probeRefs.filter((r) => r.deref() !== undefined).length;
  const after = { ...getDisposalStats() };
  record(SEC, 'FinalizationRegistry safety net reclaims undeleted handles after gc()', after.gcCollected > 0, {
    gcExposed: Boolean(globalThis.gc),
    created: probeRefs.length,
    wrappersStillAlive: alive,
    stats: after,
    note: 'defect observed on brepjs 20.32.2 / Node 25.9; cause in 06-finalizer-repro.mjs',
  });

  // 2. Explicit scope disposal (the path the kernel code itself uses).
  resetDisposalStats();
  const { withScope, box: mk } = await import('brepjs');
  withScope((scope) => {
    for (let i = 0; i < 100; i++) {
      scope.register?.(mk(5, 5, 5));
    }
  });
  const scoped = { ...getDisposalStats() };
  record(SEC, 'withScope releases handles on exit', scoped.liveHandles === 0 && scoped.scopeExits > 0, {
    scoped,
  });

  // 3. Worker thread: same kernel, separate WASM heap, result returned as a number.
  const workerFile = fileURLToPath(import.meta.url);
  const w = await runWorker(workerFile);
  record(SEC, 'kernel runs in a worker_thread and returns the same volume', Math.abs(w.vol - 7214.6018) < 0.01, {
    workerVolume: w.vol,
    workerMs: w.ms,
    workerStats: w.stats,
    note: 'Node worker_threads, not a browser Web Worker',
  });

  // 4. Main-thread responsiveness while the worker computes: count timer ticks during the job.
  let ticks = 0;
  const tick = setInterval(() => ticks++, 5);
  const w2 = await runWorker(workerFile);
  clearInterval(tick);
  record(SEC, 'main thread keeps ticking while the worker runs the kernel', ticks > 0, {
    timerTicksDuringJob: ticks,
    jobMs: w2.ms,
  });

}

function runWorker(file) {
  return new Promise((resolve, reject) => {
    const w = new Worker(file);
    w.once('message', (m) => resolve(m));
    w.once('error', reject);
    w.once('exit', (code) => {
      if (code !== 0) reject(new Error(`worker exit ${code}`));
    });
  });
}

