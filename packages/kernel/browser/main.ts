// Test-only page: runs the kernel worker in Chromium and publishes results and timings on window.__kernelProbe.
import { createKernelClient, type KernelClient } from '../src/index.js';
import type { BodyRef } from './types.js';

const out = document.getElementById('out')!;
const timings: Record<string, number> = {};

/** Main-thread ticker: the longest gap between timer ticks while the worker is busy. */
function startTicker(): () => { maxGapMs: number; ticks: number } {
  let last = performance.now();
  let maxGap = 0;
  let ticks = 0;
  let live = true;
  const tick = () => {
    const now = performance.now();
    maxGap = Math.max(maxGap, now - last);
    last = now;
    ticks++;
    if (live) setTimeout(tick, 4);
  };
  setTimeout(tick, 4);
  return () => {
    live = false;
    return { maxGapMs: maxGap, ticks };
  };
}

async function time<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const t0 = performance.now();
  const v = await fn();
  timings[name] = performance.now() - t0;
  return v;
}

async function run(client: KernelClient) {
  const box = await time('box', () => client.run({ op: 'box', x: 20, y: 20, z: 10 }, []));
  const cyl = await time('cylinder', () => client.run({ op: 'cylinder', radius: 4, height: 12 }, []));
  void (cyl as unknown as BodyRef);
  const cut = await time('cutWithHistory', () => client.run({ op: 'cut' }, [box.shape, cyl.shape]));
  const props = await client.properties(cut.shape);
  const tess = await time('tessellate', () => client.tessellate(cut.shape, 0.05, 0.5));
  return { cutVolume: props.volume, faces: props.faces, triangles: tess.triangleCount, historyMappings: cut.history.length };
}

const client = createKernelClient({
  onCrash: (e) => ((window as unknown as { __kernelProbe: { crash?: string } }).__kernelProbe.crash = e.message),
});
(window as unknown as { __kernelProbe: unknown }).__kernelProbe = { timings, ready: false };

const stop = startTicker();
const t0 = performance.now();
try {
  // Several rounds keep the worker busy long enough to observe the main thread.
  let summary: unknown = null;
  for (let i = 0; i < 20; i++) summary = await run(client);
  const ticker = stop();
  const probe = {
    timings,
    ready: true,
    summary,
    totalMs: performance.now() - t0,
    ticker,
    sessionId: client.sessionId,
  };
  Object.assign((window as unknown as { __kernelProbe: object }).__kernelProbe, probe);
  out.textContent = JSON.stringify(probe, null, 2);
} catch (e) {
  stop();
  const message = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  Object.assign((window as unknown as { __kernelProbe: object }).__kernelProbe, { ready: true, error: message });
  out.textContent = message;
}
