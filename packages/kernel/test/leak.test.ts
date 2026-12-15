/**
 * Leak test. The same modelling cycle runs 200 times on one session: sketch, extrude, cut, fillet,
 * tessellate, read properties and descriptors, export, then release every token the cycle made. After each
 * cycle the live WASM handle count and the session token count must equal their values before the first
 * cycle. A handle that escapes a scope shows up as growth here.
 */
import { describe, it, expect } from 'vitest';
import { KernelSession } from '../src/session.js';
import { rectProfile } from './helpers.js';
import type { ShapeToken } from '../src/contract.js';

const ITERATIONS = 200;

async function cycle(s: KernelSession): Promise<void> {
  const made: ShapeToken[] = [];
  const keep = (t: ShapeToken) => (made.push(t), t);
  try {
    const f = keep((await s.run({ op: 'profileFace', profile: rectProfile(0, 0, 20, 20) }, [])).shape);
    const body = keep((await s.run({ op: 'extrude', mode: { kind: 'oneSide', distance: 10 } }, [f])).shape);
    const cyl0 = keep((await s.run({ op: 'cylinder', radius: 4, height: 12 }, [])).shape);
    const tool = keep((await s.run({ op: 'translate', x: 10, y: 10, z: -1 }, [cyl0])).shape);
    const cut = keep((await s.run({ op: 'cut' }, [body, tool])).shape);
    const vertical = s.describe(cut).edges.find((e) => Math.abs((e.fingerprint.length ?? 0) - 10) < 1e-6 && Math.abs(e.fingerprint.centroid[0]) < 1e-6 && Math.abs(e.fingerprint.centroid[1]) < 1e-6);
    expect(vertical, 'the cut body has a vertical corner edge').toBeDefined();
    keep((await s.run({ op: 'fillet', radius: 1, edges: [{ input: 0, kind: 'edge', index: vertical!.index }] }, [cut])).shape);
    // Every cycle gives the same cut volume: 4000 - 16 pi 10.
    expect(s.properties(cut).volume).toBeCloseTo(4000 - 16 * Math.PI * 10, 6);
    const mesh = s.tessellate(cut, 0.1, 0.5);
    expect(mesh.triangleCount).toBeGreaterThan(0);
    s.properties(cut);
    s.describe(cut);
    s.exportStl(cut, 0.1);
    s.exportStep(cut);
  } finally {
    for (const t of made) await s.release(t);
  }
}

describe('leak: 200 modelling cycles on one session', () => {
  it('live handles and tokens return to the baseline after every cycle', async () => {
    const s = await KernelSession.create();
    try {
      // One warm-up cycle so lazily created kernel state is in place before the baseline is read.
      await cycle(s);
      const base = s.stats();
      expect(base.tokens).toBe(0);
      for (let i = 1; i <= ITERATIONS; i++) {
        await cycle(s);
        const now = s.stats();
        if (now.liveHandles !== base.liveHandles || now.tokens !== base.tokens) {
          throw new Error(`leak at cycle ${i}: handles ${now.liveHandles} (baseline ${base.liveHandles}), tokens ${now.tokens} (baseline ${base.tokens})`);
        }
      }
      expect(s.stats()).toEqual(base);
    } finally {
      s.disposeSync();
    }
  }, 120_000);

  it('releasing every token returns the live handle count to zero, and dispose then refuses work', async () => {
    const s = await KernelSession.create();
    const tokens: ShapeToken[] = [];
    for (let i = 0; i < 20; i++) tokens.push((await s.run({ op: 'box', x: 1 + i, y: 2, z: 3 }, [])).shape);
    expect(s.stats().tokens).toBe(20);
    expect(s.stats().liveHandles).toBeGreaterThan(0);
    for (const t of tokens) s.releaseSync(t);
    expect(s.stats()).toEqual({ tokens: 0, liveHandles: 0 });
    s.disposeSync();
    await expect(s.run({ op: 'box', x: 1, y: 1, z: 1 }, [])).rejects.toMatchObject({ code: 'UNKNOWN_TOKEN' });
  });
});
