import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { timingsIn } from '../src/run/llama';
import { danger, parseSample, SAFE, type Sample } from '../src/run/monitor';
import { configFor, profiles } from '../src/run/profiles';
import { ROOT } from '../src/run/store';

const at = (o: Partial<Sample>): Sample => ({ at: 0, free: 50, pressure: 1, swapMB: 500, swapoutMB: 0, readMB: 0, writtenMB: 0, ...o });

describe('the monitor for local models', () => {
  it('reads what macOS reports, and adds up the disks', () => {
    const s = parseSample(7, '81\n1\ntotal = 2048.00M  used = 546.06M  free = 1501.94M  (encrypted)\n', 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nSwapouts:   100.\n', '"Bytes (Read)"=5000000,"Bytes (Write)"=2000000\n"Bytes (Read)"=1000000,"Bytes (Write)"=0');
    expect(s).toEqual({ at: 7, free: 81, pressure: 1, swapMB: 546.06, swapoutMB: 1.6384, readMB: 6, writtenMB: 2 });
  });

  it('stops for low memory that lasts, critical pressure, a growing swap file and a full disk', () => {
    expect(danger([at({}), at({ free: 5 })], SAFE, 60)).toBeNull();
    expect(danger([at({}), at({ free: 5 }), at({ free: 5 })], SAFE, 60)).toMatch(/memory is free/);
    expect(danger([at({ pressure: 4 })], SAFE, 60)).toMatch(/critical/);
    expect(danger([at({}), at({ swapMB: 1500 })], SAFE, 60)).toBeNull();
    expect(danger([at({}), at({ swapMB: 1600 })], SAFE, 60)).toMatch(/swap/);
    expect(danger([at({})], SAFE, 10)).toMatch(/disk/);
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
