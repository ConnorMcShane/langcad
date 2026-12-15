// Test-only page: runs the kernel worker in Chromium. It publishes results on window.__kernelProbe for the
// Playwright spec in e2e/worker.e2e.ts. Every round checks the cut volume against the analytic value, and
// releases every token it made.
import { createKernelClient, type KernelClient, type ShapeToken } from '../src/index.js';

const out = document.getElementById('out')!;
const ROUNDS = 20;
/** Analytic volume of a 20 x 20 x 10 box with a through hole of r = 4 (height 10): 4000 - 16 pi 10. */
const CUT_VOLUME = 4000 - 16 * Math.PI * 10;

type Probe = {
  ready: boolean;
  timings: Record<string, number[]>;
  rounds: number;
  cutVolume?: number;
  faces?: number;
  triangles?: number;
  historyMappings?: number;
  maxGapMs?: number;
  ticks?: number;
  sessionId?: string;
  error?: string;
};

const probe: Probe = { ready: false, timings: {}, rounds: 0 };
(window as unknown as { __kernelProbe: Probe }).__kernelProbe = probe;

/** Main-thread ticker: the longest gap between timer ticks. A busy main thread shows up as a long gap. */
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
  (probe.timings[name] ??= []).push(performance.now() - t0);
  return v;
}

async function round(client: KernelClient): Promise<void> {
  const made: ShapeToken[] = [];
  try {
    const box = await time('box', () => client.run({ op: 'box', x: 20, y: 20, z: 10 }, []));
    made.push(box.shape);
    const cyl0 = await time('cylinder', () => client.run({ op: 'cylinder', radius: 4, height: 12 }, []));
    made.push(cyl0.shape);
    const tool = await time('translate', () => client.run({ op: 'translate', x: 10, y: 10, z: -1 }, [cyl0.shape]));
    made.push(tool.shape);
    const cut = await time('cut', () => client.run({ op: 'cut' }, [box.shape, tool.shape]));
    made.push(cut.shape);
    const props = await time('properties', () => client.properties(cut.shape));
    const tess = await time('tessellate', () => client.tessellate(cut.shape, 0.05, 0.5));
    if (Math.abs(props.volume - CUT_VOLUME) > 1e-6) {
      throw new Error(`cut volume ${props.volume}, expected ${CUT_VOLUME}`);
    }
    probe.cutVolume = props.volume;
    probe.faces = props.faces;
    probe.triangles = tess.triangleCount;
    probe.historyMappings = cut.history.length;
  } finally {
    for (const t of made) await client.release(t);
  }
}

const client = createKernelClient({
  onCrash: (e) => {
    probe.error = `worker crashed: ${e.message}`;
  },
});

const stop = startTicker();
try {
  for (let i = 0; i < ROUNDS; i++) {
    await round(client);
    probe.rounds = i + 1;
  }
  const gap = stop();
  probe.maxGapMs = gap.maxGapMs;
  probe.ticks = gap.ticks;
  probe.sessionId = client.sessionId;
  const stats = await client.stats();
  if (stats.tokens !== 0) probe.error = `tokens left after rounds: ${stats.tokens}`;
} catch (e) {
  stop();
  probe.error = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
} finally {
  probe.ready = true;
  out.textContent = JSON.stringify(probe, null, 2);
}
