/** A join of bodies with room between them puts them side by side, without cutting. It must say the same as a join that cuts. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KernelSession } from '../src/session.js';
import type { KernelResult } from '../src/contract.js';
import { close } from './helpers.js';

let s: KernelSession;
beforeAll(async () => {
  s = await KernelSession.create();
});
afterAll(() => s.disposeSync());

const box = async (size: number, x: number): Promise<KernelResult> => {
  const b = await s.run({ op: 'box', x: size, y: size, z: size }, []);
  return s.run({ op: 'translate', x: x, y: 0, z: 0 }, [b.shape]);
};
/** Each input face and edge must lead to the one of the same size in the same place. */
function expectTrue(out: KernelResult, inputs: readonly KernelResult[]): void {
  for (const [input, body] of inputs.entries()) {
    for (const kind of ['face', 'edge'] as const) {
      const list = kind === 'face' ? 'faces' : 'edges';
      for (const sub of body[list]) {
        const m = out.history.filter((h) => h.from.input === input && h.from.kind === kind && h.from.index === sub.index);
        expect(m).toHaveLength(1);
        expect(m[0]!.relation).toBe('same');
        const to = out[list].find((x) => x.index === m[0]!.to[0]!.index)!;
        for (let k = 0; k < 3; k++) close(to.fingerprint.centroid[k]!, sub.fingerprint.centroid[k]!, 1e-9, 1e-6);
      }
    }
  }
}

describe('a join', () => {
  it('of two bodies apart keeps both, with every face and edge followed', async () => {
    const a = await box(10, 0);
    const b = await box(4, 20);
    const out = await s.run({ op: 'fuse' }, [a.shape, b.shape]);
    expect(out.solids).toBe(2);
    close(out.volume, 1064, 1e-9, 1e-6);
    expect([out.faces.length, out.edges.length]).toEqual([12, 24]);
    expectTrue(out, [a, b]);
    // The result is a body like any other: it can be joined and cut again.
    const c = await box(4, 40);
    const three = await s.run({ op: 'fuse' }, [out.shape, c.shape]);
    expect(three.solids).toBe(3);
    expectTrue(three, [out, c]);
    const bridge = await box(12, 9);
    expect((await s.run({ op: 'fuse' }, [out.shape, bridge.shape])).solids).toBe(1);
    close((await s.run({ op: 'cut' }, [out.shape, bridge.shape])).volume, 1064 - 100 - 16, 1e-9, 1e-6);
  });
  it('of two bodies whose boxes meet still cuts and merges', async () => {
    const a = await box(10, 0);
    const b = await box(10, 10);
    const out = await s.run({ op: 'fuse' }, [a.shape, b.shape]);
    expect([out.solids, out.faces.length]).toEqual([1, 6]);
    close(out.volume, 2000, 1e-9, 1e-6);
  });
  it('that leaves nothing to merge keeps its history', async () => {
    const a = await box(10, 0);
    const b = await box(4, 8);
    const small = await s.run({ op: 'translate', x: 0, y: 3, z: 3 }, [b.shape]);
    const out = await s.run({ op: 'fuse' }, [a.shape, small.shape]);
    expect(out.solids).toBe(1);
    close(out.volume, 1000 + 2 * 16, 1e-9, 1e-6);
    expect(out.faces).toHaveLength(11);
    expect(new Set(out.history.filter((h) => h.from.kind === 'face').map((h) => `${h.from.input}:${h.from.index}`)).size).toBe(12);
  });
  it('releases what it made on the way', async () => {
    const a = await box(10, 0);
    const b = await box(4, 20);
    const before = s.stats().liveHandles;
    const out = await s.run({ op: 'fuse' }, [a.shape, b.shape]);
    expect(s.stats().liveHandles).toBe(before + 1);
    expect(out.solids).toBe(2);
  });
  it('and a cut describe the faces and edges they left alone as a fresh look does', async () => {
    const block = await box(10, 0);
    const corner = await s.run({ op: 'translate', x: 0, y: 5, z: 5 }, [(await box(10, 5)).shape]);
    const cut = await s.run({ op: 'cut' }, [block.shape, corner.shape]);
    const far = await box(3, 40);
    const joined = await s.run({ op: 'fuse' }, [cut.shape, far.shape]);
    const again = await s.run({ op: 'cut' }, [joined.shape, (await box(2, 1)).shape]);
    for (const r of [cut, joined, again]) {
      const fresh = s.describe(r.shape);
      expect(r.faces).toEqual(fresh.faces);
      expect(r.edges).toEqual(fresh.edges);
    }
  });
});
