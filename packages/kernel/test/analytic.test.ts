/**
 * Analytic checks on the real kernel: volumes, areas, bounding boxes, centres of mass, face and edge
 * counts and validity. Every expected value is closed-form and written out in the test.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { KernelSession } from '../src/session.js';
import { close, rectProfile, sameVec } from './helpers.js';
import type { ShapeToken } from '../src/contract.js';

let s: KernelSession;

/** The vertical edge at x = 20, y = 20 of a 20 x 20 x 10 box: midpoint (20, 20, 5), length 10. */
function verticalEdgeAt20(token: ShapeToken) {
  const e = s.describe(token).edges.find(
    (x) => Math.abs(x.fingerprint.centroid[0] - 20) < 1e-6 && Math.abs(x.fingerprint.centroid[1] - 20) < 1e-6 && Math.abs((x.fingerprint.length ?? 0) - 10) < 1e-6,
  );
  if (!e) throw new Error('vertical edge not found');
  return e;
}
beforeAll(async () => {
  s = await KernelSession.create();
});
afterAll(() => s.disposeSync());

async function body(op: Parameters<KernelSession['run']>[0], inputs: ShapeToken[] = []): Promise<ShapeToken> {
  return (await s.run(op, inputs)).shape;
}

describe('primitives', () => {
  it('box 20 x 20 x 10: volume, area, centre, bbox and counts', async () => {
    const b = await body({ op: 'box', x: 20, y: 20, z: 10 });
    const p = s.properties(b);
    close(p.volume, 4000, 1e-9);
    close(p.area, 2 * (400 + 200 + 200), 1e-9);
    sameVec(p.centerOfMass, [10, 10, 5]);
    sameVec(p.bbox.min, [0, 0, 0]);
    sameVec(p.bbox.max, [20, 20, 10]);
    expect([p.faces, p.edges, p.vertices]).toEqual([6, 12, 8]);
    expect(p.valid).toBe(true);
  });

  it('cylinder r = 4, h = 12: volume and area against 2 pi r h and 2 pi r (r + h)', async () => {
    const c = await body({ op: 'cylinder', radius: 4, height: 12 });
    const p = s.properties(c);
    close(p.volume, Math.PI * 16 * 12, 1e-9);
    close(p.area, 2 * Math.PI * 4 * (4 + 12), 1e-9);
    expect(p.faces).toBe(3);
    expect(p.valid).toBe(true);
  });

  it('sphere r = 5: volume 4/3 pi r^3 and area 4 pi r^2', async () => {
    const sp = await body({ op: 'sphere', radius: 5 });
    const p = s.properties(sp);
    close(p.volume, (4 / 3) * Math.PI * 125, 1e-9);
    close(p.area, 4 * Math.PI * 25, 1e-9);
    expect(p.faces).toBe(1);
  });

  it('translate moves the bbox and keeps the volume', async () => {
    const b = await body({ op: 'box', x: 2, y: 3, z: 4 });
    const t = await body({ op: 'translate', x: 10, y: -1, z: 2 }, [b]);
    const p = s.properties(t);
    close(p.volume, 24, 1e-9);
    sameVec(p.bbox.min, [10, -1, 2]);
    sameVec(p.bbox.max, [12, 2, 6]);
  });
});

describe('profiles and sweeps', () => {
  it('rectangle extruded one side: volume w h d and six faces', async () => {
    const f = await s.run({ op: 'profileFace', profile: rectProfile(0, 0, 8, 5) }, []);
    close(s.properties(f.shape).area, 40, 1e-9);
    const e = await s.run({ op: 'extrude', mode: { kind: 'oneSide', distance: 3 } }, [f.shape]);
    const p = s.properties(e.shape);
    close(p.volume, 120, 1e-9);
    expect(p.faces).toBe(6);
  });

  it('rectangle with a circular hole: face area 400 - 9 pi, extruded 5 gives 7 faces', async () => {
    const profile = {
      ...rectProfile(0, 0, 20, 20),
      holes: [{ kind: 'circle' as const, center: [10, 10] as const, radius: 3 }],
    };
    const f = await s.run({ op: 'profileFace', profile }, []);
    close(s.properties(f.shape).area, 400 - 9 * Math.PI, 1e-9);
    const e = await s.run({ op: 'extrude', mode: { kind: 'oneSide', distance: 5 } }, [f.shape]);
    const p = s.properties(e.shape);
    close(p.volume, (400 - 9 * Math.PI) * 5, 1e-9);
    expect(p.faces).toBe(7);
    expect(p.valid).toBe(true);
  });

  it('D shape with an arc: area pi r^2 / 2 and extruded area against the analytic value', async () => {
    // Segment from (0,-5) up to (0,5), then a three-point arc through (5,0) back to (0,-5).
    const profile = {
      frame: { origin: [0, 0, 0] as const, xDir: [1, 0, 0] as const, normal: [0, 0, 1] as const },
      outer: {
        kind: 'path' as const,
        start: [0, -5] as const,
        segments: [
          { kind: 'line' as const, to: [0, 5] as const },
          { kind: 'arc' as const, via: [5, 0] as const, to: [0, -5] as const },
        ],
      },
    };
    const f = await s.run({ op: 'profileFace', profile }, []);
    close(s.properties(f.shape).area, (Math.PI * 25) / 2, 1e-9);
    const e = await s.run({ op: 'extrude', mode: { kind: 'oneSide', distance: 10 } }, [f.shape]);
    close(s.properties(e.shape).volume, ((Math.PI * 25) / 2) * 10, 1e-9);
    expect(s.properties(e.shape).faces).toBe(4);
  });

  it('half disc by interpolated splines: the relative area error converges as points are added', async () => {
    // Spline from the start (0, -r) through n points on the circle to the top (0, r); a line closes it.
    // Each row is [interior points, bound on the relative error]. Measured: 3 -> 4.4e-3, 7 -> 1.6e-4, 15 -> 3.4e-6.
    const r = 5;
    const exact = (Math.PI * r * r) / 2;
    const rows: [number, number][] = [
      [3, 5e-3],
      [7, 2e-4],
      [15, 1e-5],
    ];
    const errors: number[] = [];
    for (const [n, bound] of rows) {
      const through: [number, number][] = [];
      for (let k = 1; k <= n; k++) {
        const a = -Math.PI / 2 + (k * Math.PI) / (n + 1);
        through.push([r * Math.cos(a), r * Math.sin(a)]);
      }
      through.push([0, r]);
      const profile = {
        frame: { origin: [0, 0, 0] as const, xDir: [1, 0, 0] as const, normal: [0, 0, 1] as const },
        outer: {
          kind: 'path' as const,
          start: [0, -r] as const,
          segments: [
            { kind: 'spline' as const, through },
            { kind: 'line' as const, to: [0, -r] as const },
          ],
        },
      };
      const f = await s.run({ op: 'profileFace', profile }, []);
      const err = Math.abs(s.properties(f.shape).area - exact) / exact;
      errors.push(err);
      expect(err, `${n} interior points`).toBeLessThan(bound);
    }
    // Refining the points must shrink the error at every step, not just sit under a threshold.
    for (let i = 1; i < errors.length; i++) expect(errors[i]!).toBeLessThan(errors[i - 1]!);
  });

  it('a profile on a tilted frame extrudes along its normal', async () => {
    // Frame in the YZ plane: normal +X, so a 2 x 3 rectangle extruded 4 lands at x in [0, 4].
    const profile = {
      frame: { origin: [0, 0, 0] as const, xDir: [0, 1, 0] as const, normal: [1, 0, 0] as const },
      outer: { ...rectProfile(0, 0, 2, 3).outer },
    };
    const f = await s.run({ op: 'profileFace', profile }, []);
    const e = await s.run({ op: 'extrude', mode: { kind: 'oneSide', distance: 4 } }, [f.shape]);
    const p = s.properties(e.shape);
    close(p.volume, 24, 1e-9);
    close(p.bbox.min[0], 0, 0, 1e-9);
    close(p.bbox.max[0], 4, 0, 1e-9);
    close(p.bbox.max[1], 2, 0, 1e-9);
    close(p.bbox.max[2], 3, 0, 1e-9);
  });

  it('symmetric extrude centres on the profile plane; two-sided spans both distances', async () => {
    const f = await s.run({ op: 'profileFace', profile: rectProfile(0, 0, 20, 20) }, []);
    const sym = await s.run({ op: 'extrude', mode: { kind: 'symmetric', distance: 10 } }, [f.shape]);
    const ps = s.properties(sym.shape);
    close(ps.volume, 4000, 1e-9);
    close(ps.bbox.min[2], -5, 0, 1e-9);
    close(ps.bbox.max[2], 5, 0, 1e-9);
    const two = await s.run({ op: 'extrude', mode: { kind: 'twoSided', distanceA: 3, distanceB: 7 } }, [f.shape]);
    const pt = s.properties(two.shape);
    close(pt.volume, 4000, 1e-9);
    close(pt.bbox.min[2], -7, 0, 1e-9);
    close(pt.bbox.max[2], 3, 0, 1e-9);
  });

  it('revolve a rectangle [2,4] x [0,5] about Z: Pappus volume 60 pi', async () => {
    const profile = {
      frame: { origin: [0, 0, 0] as const, xDir: [1, 0, 0] as const, normal: [0, 1, 0] as const },
      outer: rectProfile(2, 0, 2, 5).outer,
    };
    // The rectangle lies in the XZ plane (frame normal +Y); the axis is Z through the origin.
    const f = await s.run({ op: 'profileFace', profile }, []);
    const r = await s.run({ op: 'revolve', origin: [0, 0, 0], direction: [0, 0, 1], angle: 2 * Math.PI }, [f.shape]);
    const p = s.properties(r.shape);
    close(p.volume, 60 * Math.PI, 1e-6);
    expect(p.faces).toBe(4);
    expect(p.valid).toBe(true);
  });

  it('partial revolve by pi/2 adds two caps: volume 15 pi and six faces', async () => {
    const profile = {
      frame: { origin: [0, 0, 0] as const, xDir: [1, 0, 0] as const, normal: [0, 1, 0] as const },
      outer: rectProfile(2, 0, 2, 5).outer,
    };
    const f = await s.run({ op: 'profileFace', profile }, []);
    const r = await s.run({ op: 'revolve', origin: [0, 0, 0], direction: [0, 0, 1], angle: Math.PI / 2 }, [f.shape]);
    const p = s.properties(r.shape);
    close(p.volume, 15 * Math.PI, 1e-6);
    expect(p.faces).toBe(6);
  });
});

describe('booleans', () => {
  it('fuse of two overlapping 10 mm cubes: 2000 - 125', async () => {
    const a = await body({ op: 'box', x: 10, y: 10, z: 10 });
    const b0 = await body({ op: 'box', x: 10, y: 10, z: 10 });
    const b = await body({ op: 'translate', x: 5, y: 5, z: 5 }, [b0]);
    const u = await s.run({ op: 'fuse' }, [a, b]);
    const p = s.properties(u.shape);
    close(p.volume, 1875, 1e-9);
    expect(p.valid).toBe(true);
  });

  it('cut a through cylinder from a 20 x 20 x 10 box: 4000 - 160 pi, 7 faces', async () => {
    const box = await body({ op: 'box', x: 20, y: 20, z: 10 });
    const c0 = await body({ op: 'cylinder', radius: 4, height: 12 });
    const cyl = await body({ op: 'translate', x: 10, y: 10, z: -1 }, [c0]);
    const c = await s.run({ op: 'cut' }, [box, cyl]);
    const p = s.properties(c.shape);
    close(p.volume, 4000 - 160 * Math.PI, 1e-9);
    expect(p.faces).toBe(7);
    expect(p.valid).toBe(true);
  });

  it('intersect of two overlapping cubes keeps the 5 mm overlap: 125', async () => {
    const a = await body({ op: 'box', x: 10, y: 10, z: 10 });
    const b0 = await body({ op: 'box', x: 10, y: 10, z: 10 });
    const b = await body({ op: 'translate', x: 5, y: 5, z: 5 }, [b0]);
    const i = await s.run({ op: 'intersect' }, [a, b]);
    close(s.properties(i.shape).volume, 125, 1e-9);
  });

  it('disjoint fuse keeps both solids in a compound', async () => {
    const a = await body({ op: 'box', x: 2, y: 2, z: 2 });
    const b0 = await body({ op: 'box', x: 3, y: 3, z: 3 });
    const b = await body({ op: 'translate', x: 10, y: 0, z: 0 }, [b0]);
    const u = await s.run({ op: 'fuse' }, [a, b]);
    const p = s.properties(u.shape);
    close(p.volume, 8 + 27, 1e-9);
    // Both solids are there: the bbox spans the 2 mm box at x in [0, 2] and the 3 mm box at x in [10, 13].
    close(p.bbox.min[0], 0, 0, 1e-9);
    close(p.bbox.max[0], 13, 0, 1e-9);
    close(p.bbox.max[1], 3, 0, 1e-9);
    expect(s.tessellate(u.shape, 0.1, 0.5).faceCount).toBe(12);
  });
});

describe('edge features', () => {
  it('fillet one vertical edge r = 2: volume 4000 - (1 - pi/4) r^2 x 10 = 3991.416', async () => {
    const b = await body({ op: 'box', x: 20, y: 20, z: 10 });
    const p0 = s.properties(b);
    expect(p0.faces).toBe(6);
    // The vertical edge at x = 20, y = 20 has its midpoint at (20, 20, 5) and length 10.
    const e = verticalEdgeAt20(b);
    const f = await s.run({ op: 'fillet', radius: 2, edges: [{ input: 0, kind: 'edge', index: e.index }] }, [b]);
    const p = s.properties(f.shape);
    close(p.volume, 4000 - (1 - Math.PI / 4) * 4 * 10, 1e-9);
    expect(p.faces).toBe(7);
    expect(p.valid).toBe(true);
    // The rounded face is a cylinder of radius r = 2 spanning a quarter turn: area (pi r / 2) * h.
    const rounded = f.faces.find((x) => x.fingerprint.geom === 'cylinder');
    expect(rounded?.fingerprint.radius).toBeCloseTo(2, 9);
    close(rounded?.fingerprint.area ?? Number.NaN, (Math.PI * 2 * 10) / 2, 1e-9);
  });

  it('chamfer one vertical edge by 1: removes a triangular prism of area 1/2, volume 3995', async () => {
    const b = await body({ op: 'box', x: 20, y: 20, z: 10 });
    const e = verticalEdgeAt20(b);
    const c = await s.run({ op: 'chamfer', distance: 1, edges: [{ input: 0, kind: 'edge', index: e.index }] }, [b]);
    const p = s.properties(c.shape);
    close(p.volume, 4000 - 0.5 * 10, 1e-9);
    expect(p.faces).toBe(7);
    expect(p.valid).toBe(true);
  });

  it('shell a 20 x 20 x 10 box removing the top face with 1 mm walls: 4000 - 18 x 18 x 9', async () => {
    const b = await body({ op: 'box', x: 20, y: 20, z: 10 });
    const top = s.describe(b).faces.find((f) => f.fingerprint.centroid[2] > 9.9 && f.fingerprint.geom === 'plane');
    expect(top).toBeDefined();
    const sh = await s.run({ op: 'shell', thickness: 1, faces: [{ input: 0, kind: 'face', index: top!.index }] }, [b]);
    const p = s.properties(sh.shape);
    close(p.volume, 4000 - 18 * 18 * 9, 1e-6);
    expect(p.valid).toBe(true);
  });
});
