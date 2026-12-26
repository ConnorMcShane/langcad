// A body can be several loose pieces, such as two pegs of one extrude. Hollowing opens the piece whose face is picked. Volumes by hand.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { KernelResult } from '../src/contract.js';
import { KernelSession } from '../src/session.js';

let s: KernelSession;
let two: KernelResult;
beforeAll(async () => {
  s = await KernelSession.create();
  const a = await s.run({ op: 'box', x: 10, y: 10, z: 10 }, []);
  const b = await s.run({ op: 'translate', x: 30, y: 0, z: 0 }, [a.shape]);
  two = await s.run({ op: 'fuse', unify: true }, [a.shape, b.shape]);
});
afterAll(() => s.disposeSync());

const top = (r: KernelResult, x: number) => r.faces.find((f) => Math.abs(f.fingerprint.centroid[2]! - 10) < 1e-6 && Math.abs(f.fingerprint.centroid[0]! - x) < 1e-6)!.index;
const shell = (faces: number[]) => s.run({ op: 'shell', thickness: 1, faces: faces.map((index) => ({ input: 0, kind: 'face' as const, index })) }, [two.shape]);

describe('hollowing and thickening a body of several pieces', () => {
  it('hollows the piece whose face is open and leaves the other', async () => {
    expect(two.solids).toBe(2);
    for (const x of [5, 35]) {
      const r = await shell([top(two, x)]);
      expect(r.solids).toBe(2);
      // 1000 whole, and 1000 with a room of 8 x 8 x 9.
      expect(r.volume).toBeCloseTo(2000 - 576, 3);
      // Each face of the untouched piece leads to itself.
      const kept = two.faces.filter((f) => Math.abs(f.fingerprint.centroid[0]! - x) > 10);
      expect(kept).toHaveLength(6);
      for (const f of kept) {
        const m = r.history.find((h) => h.from.kind === 'face' && h.from.index === f.index)!;
        expect(m.relation).toBe('same');
        expect(r.faces[m.to[0]!.index]!.fingerprint.centroid).toEqual(f.fingerprint.centroid);
      }
      // The new inside walls belong to the hollowed piece.
      const made = r.history.filter((h) => h.relation === 'generated').flatMap((h) => h.to).filter((o) => o.kind === 'face');
      expect(made.length).toBeGreaterThanOrEqual(5);
      for (const o of made) expect(Math.abs(r.faces[o.index]!.fingerprint.centroid[0]! - x)).toBeLessThan(6);
    }
  });

  it('hollows both when a face of each is open, and keeps no handle', async () => {
    const warm = await shell([top(two, 5), top(two, 35)]);
    expect(warm.volume).toBeCloseTo(2000 - 1152, 3);
    await s.release(warm.shape);
    const before = s.stats().liveHandles;
    for (let i = 0; i < 5; i++) await s.release((await shell([top(two, 5), top(two, 35)])).shape);
    expect(s.stats().liveHandles).toBe(before);
  });

  it('moves a face of one piece out or in, and leaves the other', async () => {
    for (const distance of [2, -2]) {
      const r = await s.run({ op: 'offsetFaces', distance, faces: [{ input: 0, kind: 'face', index: top(two, 35) }] }, [two.shape]);
      expect(r.solids).toBe(2);
      expect(r.volume).toBeCloseTo(2000 + distance * 100, 3);
      const moved = r.faces.filter((f) => Math.abs(f.fingerprint.centroid[2]! - (10 + distance)) < 1e-6);
      expect(moved.map((f) => Math.round(f.fingerprint.centroid[0]!))).toEqual([35]);
    }
  });
});
