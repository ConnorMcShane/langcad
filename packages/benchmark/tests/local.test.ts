import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { timingsIn } from '../src/run/llama';
import { danger, Monitor, parseSample, SAFE, type Sample } from '../src/run/monitor';
import { configFor, profiles } from '../src/run/profiles';
import { ROOT } from '../src/run/store';

const at = (o: Partial<Sample>): Sample => ({ at: 0, free: 50, pressure: 1, swapMB: 500, swapoutMB: 0, readMB: 0, writtenMB: 0, ...o });

describe('the monitor for local models', () => {
  it('reads what macOS reports, and adds up the disks', () => {
    const s = parseSample(7, '81\n1\ntotal = 2048.00M  used = 546.06M  free = 1501.94M  (encrypted)\n', 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nSwapouts:   100.\n', '"Bytes (Read)"=5000000,"Bytes (Write)"=2000000\n"Bytes (Read)"=1000000,"Bytes (Write)"=0');
    expect(s).toEqual({ at: 7, free: 81, pressure: 1, swapMB: 546.06, swapoutMB: 1.6384, readMB: 6, writtenMB: 2 });
  });

  it('stops for low memory that lasts, critical pressure and a full disk', () => {
    expect(danger([at({}), at({ free: 5 })], SAFE, 60)).toBeNull();
    expect(danger([at({}), at({ free: 5 }), at({ free: 5 })], SAFE, 60)).toMatch(/memory is free/);
    expect(danger([at({ pressure: 4 })], SAFE, 60)).toMatch(/critical/);
    expect(danger([at({})], SAFE, 10)).toMatch(/disk/);
  });
});

it.runIf(process.platform === 'darwin')('the monitor calls for a stop by itself, on this computer', async () => {
  const reasons: string[] = [];
  const monitor = new Monitor((r) => reasons.push(r), { ...SAFE, minFree: 101 });
  await monitor.start(50);
  try {
    await expect.poll(() => reasons.length, { timeout: 5000 }).toBe(1);
  } finally {
    monitor.stop();
  }
  expect(reasons[0]).toMatch(/memory is free/);
  expect(monitor.stopped).toBe(reasons[0]);
});

describe('the limits on swapping', () => {
  /** A sample every second, with what was written to the swap file by then. */
  const seconds = (n: number, written: (s: number) => number): Sample[] => Array.from({ length: n + 1 }, (_, s) => at({ at: s * 1000, swapoutMB: 9000 + written(s), swapMB: 500 + written(s) }));

  it('let a burst pass, also a large one, and a large swap file', () => {
    expect(danger(seconds(120, (s) => Math.min(s, 10) * 300), SAFE, 60)).toBeNull();
    for (let n = 1; n < 90; n++) expect(danger(seconds(n, (s) => Math.min(Math.max(s - 20, 0), 15) * 200), SAFE, 60)).toBeNull();
  });

  it('stop a model that writes to it for a whole minute, not before', () => {
    expect(danger(seconds(59, (s) => s * 20), SAFE, 60)).toBeNull();
    expect(danger(seconds(60, (s) => s * 20), SAFE, 60)).toMatch(/for a minute/);
    expect(danger(seconds(300, (s) => s * 2), SAFE, 60)).toBeNull();
  });

  it('stop slow writing that adds up within an hour', () => {
    expect(danger(seconds(3000, (s) => s * 3), SAFE, 60)).toMatch(/within an hour/);
    expect(danger(seconds(7200, (s) => s * 2), SAFE, 60)).toBeNull();
  });
});

describe('profiles for local models', () => {
  it('are all valid settings on top of the app config', () => {
    const raw: unknown = JSON.parse(readFileSync(join(ROOT, 'apps/server/ai.config.json'), 'utf8'));
    for (const [name, p] of Object.entries(profiles())) {
      const [model, ...others] = configFor(name, p, raw).llama.models;
      expect(others).toEqual([]);
      expect(model!.id).toBe(name);
      if (p.args) expect(model!.args).toHaveLength((p.args as string[]).length);
    }
  });

  it('name a base that exists', () => {
    expect(() => configFor('x', { base: 'nothing' })).toThrow(/not in the app's config/);
  });
});

it('finds the last timings of a reply', () => {
  const event = (n: number): string => `data: {"choices":[],"timings":{"prompt_n":${n},"prompt_ms":1,"predicted_n":2,"predicted_ms":3}}`;
  expect(timingsIn(`data: {"choices":[]}\n${event(1)}\n${event(5)}\ndata: [DONE]`)?.prompt_n).toBe(5);
  expect(timingsIn('data: [DONE]')).toBeNull();
});
