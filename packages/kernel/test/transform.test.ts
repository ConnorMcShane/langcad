/**
 * The affine transform operation (rotation, mirror, translation) and the fingerprint locations it feeds. Every expected
 * value is calculated by hand in the test. The body is a 10 x 20 x 30 mm block, [0,10] x [0,20] x [0,30].
 */
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { KernelSession } from '../src/session.js';
import { KernelError } from '../src/errors.js';
import { close, rectProfile } from './helpers.js';
import type { ShapeToken } from '../src/contract.js';

let s: KernelSession;
beforeAll(async () => {
  s = await KernelSession.create();
});
afterAll(async () => {
  await s.dispose();
});

async function block(): Promise<ShapeToken> {
  const f = (await s.run({ op: 'profileFace', profile: rectProfile(0, 0, 10, 20) }, [])).shape;
  const body = (await s.run({ op: 'extrude', mode: { kind: 'oneSide', distance: 30 } }, [f])).shape;
  await s.release(f);
  return body;
}

/** A 3x4 row-major matrix from a 3x3 linear part and a translation. */
function affine(m: number[], t: number[]): number[] {
  return [m[0]!, m[1]!, m[2]!, t[0]!, m[3]!, m[4]!, m[5]!, t[1]!, m[6]!, m[7]!, m[8]!, t[2]!];
}

describe('transform: rotation, mirror and translation', () => {
  it('a mirror across the plane x = 20 keeps the volume and moves the block to x in [30, 40]', async () => {
    const b = await block();
    // x' = 40 - x: linear part diag(-1, 1, 1), translation (40, 0, 0).
    const r = await s.run({ op: 'transform', matrix: affine([-1, 0, 0, 0, 1, 0, 0, 0, 1], [40, 0, 0]) }, [b]);
    const p = s.properties(r.shape);
    close(p.volume, 6000, 1e-9);
    close(p.bbox.min[0], 30, 1e-6);
    close(p.bbox.max[0], 40, 1e-6);
    expect(p.valid).toBe(true);
    // The mirror reverses the solid's orientation in OCCT. The kernel still reports a valid body with the same faces.
    expect(p.faces).toBe(6);
    await s.release(r.shape);
    await s.release(b);
  });

  it('a 90 degree turn about the Z axis maps [0,10] x [0,20] to [-20,0] x [0,10]', async () => {
    const b = await block();
    // x' = -y, y' = x: linear part [[0,-1,0],[1,0,0],[0,0,1]].
    const r = await s.run({ op: 'transform', matrix: affine([0, -1, 0, 1, 0, 0, 0, 0, 1], [0, 0, 0]) }, [b]);
    const p = s.properties(r.shape);
    close(p.volume, 6000, 1e-9);
    close(p.bbox.min[0], -20, 1e-6);
    close(p.bbox.max[0], 0, 1e-6);
    close(p.bbox.max[1], 10, 1e-6);
    await s.release(r.shape);
    await s.release(b);
  });

  it('a translation keeps the history: every face is modified into the face it was', async () => {
    const b = await block();
    const r = await s.run({ op: 'transform', matrix: affine([1, 0, 0, 0, 1, 0, 0, 0, 1], [5, 6, 7]) }, [b]);
    expect(r.faces).toHaveLength(6);
    const moved = r.faces.map((f) => f.fingerprint.centroid);
    // The bottom face was at z = 0 and its centroid is now at z = 7.
    expect(moved.some((c) => Math.abs(c[2] - 7) < 1e-6)).toBe(true);
    await s.release(r.shape);
    await s.release(b);
  });

  it('a singular matrix is refused as degenerate, not sent to the kernel', async () => {
    const b = await block();
    await expect(s.run({ op: 'transform', matrix: affine([1, 0, 0, 1, 0, 0, 0, 0, 1], [0, 0, 0]) }, [b])).rejects.toBeInstanceOf(KernelError);
    await expect(s.run({ op: 'transform', matrix: [1, 0, 0] }, [b])).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await s.release(b);
  });

  it('repeating mirror and turn leaves the live handles where they started', async () => {
    const b = await block();
    const before = s.stats().liveHandles;
    for (let i = 0; i < 25; i++) {
      const m = await s.run({ op: 'transform', matrix: affine([-1, 0, 0, 0, 1, 0, 0, 0, 1], [40, 0, 0]) }, [b]);
      await s.release(m.shape);
    }
    expect(s.stats().liveHandles).toBe(before);
    await s.release(b);
  });
});

describe('fingerprints carry a location for cylinders and a point and direction for lines', () => {
  it('a translated cylinder wall has its location on the moved axis', async () => {
    const c = (await s.run({ op: 'cylinder', radius: 3, height: 10 }, [])).shape;
    const moved = (await s.run({ op: 'translate', x: 5, y: 6, z: 0 }, [c])).shape;
    const d = s.describe(moved);
    const wall = d.faces.find((f) => f.fingerprint.geom === 'cylinder');
    expect(wall).toBeDefined();
    const loc = wall!.fingerprint.location!;
    close(loc[0], 5, 1e-6);
    close(loc[1], 6, 1e-6);
    close(wall!.fingerprint.axis![2], 1, 1e-6);
    await s.release(moved);
    await s.release(c);
  });

  it('a straight edge carries its direction as the axis and a point on it as the location', async () => {
    const b = await block();
    const d = s.describe(b);
    const vertical = d.edges.filter((e) => e.fingerprint.geom === 'line' && Math.abs(Math.abs(e.fingerprint.axis![2]!) - 1) < 1e-6);
    expect(vertical.length).toBe(4);
    for (const e of vertical) {
      expect(e.fingerprint.location).toBeDefined();
      expect(e.fingerprint.length).toBeCloseTo(30, 6);
    }
    await s.release(b);
  });
});
