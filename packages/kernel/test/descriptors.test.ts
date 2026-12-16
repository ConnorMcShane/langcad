/**
 * Per-face and per-edge descriptors: geometry class, area or length, centroid, axis and radius, and the
 * two faces each edge joins. Checked against the closed-form shapes they describe.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { KernelSession } from '../src/session.js';
import { close } from './helpers.js';

let s: KernelSession;
beforeAll(async () => {
  s = await KernelSession.create();
});
afterAll(() => s.disposeSync());

describe('box descriptors', () => {
  it('six planar faces with the box areas, and twelve edges with the box lengths', async () => {
    const box = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const { faces, edges } = s.describe(box.shape);
    expect(faces.length).toBe(6);
    expect(faces.every((f) => f.fingerprint.type === 'face' && f.fingerprint.geom === 'plane')).toBe(true);
    const areas = faces.map((f) => f.fingerprint.area ?? Number.NaN).sort((a, b) => a - b);
    expect(areas.map((a) => +a.toFixed(9))).toEqual([200, 200, 200, 200, 400, 400]);
    expect(edges.length).toBe(12);
    const lengths = edges.map((e) => e.fingerprint.length ?? Number.NaN).sort((a, b) => a - b);
    expect(lengths.map((a) => +a.toFixed(9))).toEqual([10, 10, 10, 10, 20, 20, 20, 20, 20, 20, 20, 20]);
    expect(edges.every((e) => e.fingerprint.geom === 'line')).toBe(true);
  });

  it('each plane axis is a unit normal, and the top face normal is along z', async () => {
    const box = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const { faces } = s.describe(box.shape);
    for (const f of faces) {
      const a = f.fingerprint.axis!;
      close(Math.hypot(a[0], a[1], a[2]), 1, 0, 1e-9);
    }
    const top = faces.find((f) => Math.abs(f.fingerprint.centroid[2] - 10) < 1e-9)!;
    close(Math.abs(top.fingerprint.axis![2]), 1, 0, 1e-9);
  });

  it('every edge joins two distinct faces, and every face has four edges', async () => {
    const box = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const { edges } = s.describe(box.shape);
    const degree = new Array<number>(6).fill(0);
    for (const e of edges) {
      const [a, b] = e.faces!;
      expect(a).not.toBe(b);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(b).toBeGreaterThanOrEqual(0);
      degree[a!]! += 1;
      degree[b!]! += 1;
    }
    expect(degree).toEqual([4, 4, 4, 4, 4, 4]);
  });

  it('descriptors are deterministic: two reads of the same body agree', async () => {
    const box = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    expect(JSON.stringify(s.describe(box.shape))).toBe(JSON.stringify(s.describe(box.shape)));
  });
});

describe('curved descriptors', () => {
  it('a cylinder r = 4 has a cylinder face of radius 4, two circles of length 8 pi, and a seam line of length 12', async () => {
    const c = await s.run({ op: 'cylinder', radius: 4, height: 12 }, []);
    const { faces, edges } = s.describe(c.shape);
    const lateral = faces.find((f) => f.fingerprint.geom === 'cylinder')!;
    expect(lateral.fingerprint.radius).toBeCloseTo(4, 9);
    const circles = edges.filter((e) => e.fingerprint.geom === 'circle');
    expect(circles.length).toBe(2);
    for (const e of circles) close(e.fingerprint.length ?? Number.NaN, 8 * Math.PI, 1e-9);
    const seam = edges.filter((e) => e.fingerprint.geom === 'line');
    expect(seam.length).toBe(1);
    close(seam[0]!.fingerprint.length ?? Number.NaN, 12, 1e-9);
  });

  it('a sphere r = 5 has one spherical face of radius 5 and area 100 pi', async () => {
    const sp = await s.run({ op: 'sphere', radius: 5 }, []);
    const { faces } = s.describe(sp.shape);
    expect(faces.length).toBe(1);
    expect(faces[0]!.fingerprint.geom).toBe('sphere');
    expect(faces[0]!.fingerprint.radius).toBeCloseTo(5, 9);
    close(faces[0]!.fingerprint.area ?? Number.NaN, 100 * Math.PI, 1e-9);
  });
});

describe('planar face normals are outward', () => {
  // Each plane of the box and of the pocket, as (axis index, coordinate of the plane, sign of the outward normal).
  const expected: [number, number, number][] = [
    [0, 0, -1],
    [0, 40, 1],
    [1, 0, -1],
    [1, 20, 1],
    [2, 0, -1],
    [2, 10, 1],
    [0, 15, 1],
    [0, 25, -1],
    [1, 5, 1],
    [1, 15, -1],
  ];

  it('a box and a through pocket: every planar face has its outward normal, including the walls of the pocket', async () => {
    const body = await s.run({ op: 'box', x: 40, y: 20, z: 10 }, []);
    const tool = await s.run({ op: 'box', x: 10, y: 10, z: 30 }, []);
    const moved = await s.run({ op: 'translate', x: 15, y: 5, z: -10 }, [tool.shape]);
    const cut = await s.run({ op: 'cut' }, [body.shape, moved.shape]);
    const planes = s.describe(cut.shape).faces.filter((f) => f.fingerprint.geom === 'plane');
    expect(planes.length).toBe(10);
    const matched: string[] = [];
    for (const f of planes) {
      const a = f.fingerprint.axis!;
      const k = [0, 1, 2].find((i) => Math.abs(Math.abs(a[i]!) - 1) < 1e-9)!;
      const c = f.fingerprint.centroid[k]!;
      const hit = expected.find(([ek, ec]) => ek === k && Math.abs(ec - c) < 1e-6);
      expect(hit, `no expected plane for axis ${k} at ${c}`).toBeDefined();
      expect(Math.sign(a[k]!)).toBe(hit![2]);
      matched.push(`${k}:${hit![1]}`);
    }
    expect(new Set(matched).size).toBe(10);
  });
});
