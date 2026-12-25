/**
 * Failure cases on the real kernel. Each failure must be a KernelError with a code, a reason, the feature
 * that failed and a likely cause. Each failure must leave no handle behind, and the session must still
 * work afterwards. The geometry in each test is chosen so the expected outcome is known in closed form.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { KernelSession } from '../src/session.js';
import { KernelError } from '../src/errors.js';
import { close, rectProfile } from './helpers.js';
import type { KernelOp, ShapeToken } from '../src/contract.js';

let s: KernelSession;
beforeAll(async () => {
  s = await KernelSession.create();
});
afterAll(() => s.disposeSync());

/** Run `fn`, which must fail with a KernelError, and return that error. Any other outcome fails the test. */
async function failure(fn: () => unknown): Promise<KernelError> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof KernelError) return e;
    throw new Error(`expected a KernelError, got ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`);
  }
  throw new Error('expected a KernelError, but the call succeeded');
}

const cubeEdges = async (size: number) => {
  const cube = await s.run({ op: 'box', x: size, y: size, z: size }, []);
  return { cube, edges: s.describe(cube.shape).edges };
};

describe('oversized fillet', () => {
  it('a 10 mm cube with a 10 mm fillet fails as FILLET_FAILED and names the size against the body', async () => {
    const { cube, edges } = await cubeEdges(10);
    const vertical = edges.find((e) => Math.abs(e.fingerprint.length ?? 0) - 10 < 1e-9 && Math.abs(e.fingerprint.centroid[2] - 5) < 1e-6);
    expect(vertical).toBeDefined();
    const err = await failure(() =>
      s.run({ op: 'fillet', radius: 10, edges: [{ input: 0, kind: 'edge', index: vertical!.index }] }, [cube.shape]),
    );
    expect(err).toBeInstanceOf(KernelError);
    expect(err.code).toBe('FAILED_OPERATION');
    expect(err.reason).toBe('FILLET_FAILED');
    expect(err.feature).toBe('fillet');
    expect(err.likelyCause).toContain('10 mm is at least half the body');
  });

  it('the seam of a cylinder, and the line where a fillet runs into its wall, are named as no corner', async () => {
    const { cube, edges } = await cubeEdges(10);
    const upright = edges.filter((e) => Math.abs(e.fingerprint.centroid[2] - 5) < 1e-6);
    const round = await s.run({ op: 'fillet', radius: 5 - 1e-3, edges: upright.map((e) => ({ input: 0, kind: 'edge' as const, index: e.index })) }, [cube.shape]);
    const line = round.edges.find((e) => Math.abs(e.fingerprint.centroid[2] - 5) < 1e-6)!;
    const smooth = await failure(() => s.run({ op: 'fillet', radius: 1, edges: [{ input: 0, kind: 'edge', index: line.index }] }, [round.shape]));
    expect(smooth.reason).toBe('EDGE_IS_SMOOTH');
    const disc = await s.run({ op: 'profileFace', profile: { frame: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, outer: { kind: 'circle', center: [0, 0], radius: 5, label: 'c' } } }, []);
    const rod = await s.run({ op: 'extrude', mode: { kind: 'oneSide', distance: 10 } }, [disc.shape]);
    const seam = rod.edges.find((e) => Math.abs(e.fingerprint.centroid[2] - 5) < 1e-6)!;
    const before = s.stats().liveHandles;
    for (const op of [{ op: 'fillet' as const, radius: 1 }, { op: 'chamfer' as const, distance: 1 }]) {
      expect((await failure(() => s.run({ ...op, edges: [{ input: 0, kind: 'edge', index: seam.index }] }, [rod.shape]))).reason).toBe('EDGE_IS_SEAM');
    }
    expect(s.stats().liveHandles, 'handles after the failures').toBe(before);
  });

  it('a fillet deeper than the adjacent face (r = 11 on a 10 mm tall face) fails and leaves no handle behind', async () => {
    const box = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const horizontal = box.edges.find((e) => Math.abs((e.fingerprint.length ?? 0) - 20) < 1e-9 && Math.abs(e.fingerprint.centroid[2]) < 1e-6);
    expect(horizontal).toBeDefined();
    const before = s.stats().liveHandles;
    const err = await failure(() =>
      s.run({ op: 'fillet', radius: 11, edges: [{ input: 0, kind: 'edge', index: horizontal!.index }] }, [box.shape]),
    );
    expect(err.code).toBe('FAILED_OPERATION');
    expect(err.reason).toBe('FILLET_FAILED');
    expect(s.stats().liveHandles, 'handles after the failed fillet').toBe(before);
  });

  it('recovery: after the failure, the same fillet at a legal radius succeeds with the analytic volume', async () => {
    const { cube, edges } = await cubeEdges(10);
    const vertical = edges.find((e) => Math.abs(e.fingerprint.length ?? 0) - 10 < 1e-9 && Math.abs(e.fingerprint.centroid[2] - 5) < 1e-6)!;
    await failure(() => s.run({ op: 'fillet', radius: 10, edges: [{ input: 0, kind: 'edge', index: vertical.index }] }, [cube.shape]));
    const ok = await s.run({ op: 'fillet', radius: 9.9, edges: [{ input: 0, kind: 'edge', index: vertical.index }] }, [cube.shape]);
    // One vertical edge of length 10 rounded by r: remove (1 - pi/4) r^2 h.
    close(s.properties(ok.shape).volume, 1000 - (1 - Math.PI / 4) * 9.9 * 9.9 * 10, 1e-9);
    expect(s.properties(ok.shape).valid).toBe(true);
  });

  it('a radius above the edge length still succeeds when the adjacent faces are wide enough', async () => {
    // Edge length 10, radius 11, but each face it trims is 20 mm wide: the fillet fits, volume 4000 - (1 - pi/4) r^2 h.
    const box = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const vertical = box.edges.find((e) => Math.abs((e.fingerprint.length ?? 0) - 10) < 1e-9 && Math.abs(e.fingerprint.centroid[0]) < 1e-6 && Math.abs(e.fingerprint.centroid[1]) < 1e-6)!;
    const f = await s.run({ op: 'fillet', radius: 11, edges: [{ input: 0, kind: 'edge', index: vertical.index }] }, [box.shape]);
    close(s.properties(f.shape).volume, 4000 - (1 - Math.PI / 4) * 121 * 10, 1e-9);
    expect(s.properties(f.shape).valid).toBe(true);
  });
});

describe('tangent boolean', () => {
  // A sphere of radius 5 centred at (10, 10, 15) touches the top face of a 20 x 20 x 10 box at one point.
  async function boxAndTangentSphere(): Promise<{ box: ShapeToken; sphere: ShapeToken }> {
    const box = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const s0 = await s.run({ op: 'sphere', radius: 5 }, []);
    const sphere = await s.run({ op: 'translate', x: 10, y: 10, z: 15 }, [s0.shape]);
    return { box: box.shape, sphere: sphere.shape };
  }

  it('cut by a sphere that touches at a point removes nothing: volume 4000, valid', async () => {
    const { box, sphere } = await boxAndTangentSphere();
    const c = await s.run({ op: 'cut' }, [box, sphere]);
    const p = s.properties(c.shape);
    close(p.volume, 4000, 1e-9);
    expect(p.valid).toBe(true);
    expect(p.faces).toBe(6);
  });

  it('fuse with a sphere that touches at a point adds the sphere volume: 4000 + 4/3 pi 5^3', async () => {
    const { box, sphere } = await boxAndTangentSphere();
    const u = await s.run({ op: 'fuse' }, [box, sphere]);
    const p = s.properties(u.shape);
    close(p.volume, 4000 + (4 / 3) * Math.PI * 125, 1e-9);
    expect(p.valid).toBe(true);
  });

  it('intersect with a sphere that touches at a point leaves no solid: a typed BOOLEAN_FAILED, not an empty shape', async () => {
    const { box, sphere } = await boxAndTangentSphere();
    const before = s.stats().liveHandles;
    const err = await failure(() => s.run({ op: 'intersect' }, [box, sphere]));
    expect(err.code).toBe('FAILED_OPERATION');
    expect(err.reason).toBe('BOOLEAN_FAILED');
    expect(err.feature).toBe('boolean');
    expect(err.message).toContain('no faces');
    expect(err.likelyCause).toContain('tangent');
    expect(s.stats().liveHandles, 'handles after the failed intersect').toBe(before);
  });
});

describe('self-intersecting and degenerate profiles', () => {
  const frame = { origin: [0, 0, 0] as const, xDir: [1, 0, 0] as const, normal: [0, 0, 1] as const };

  it('a bow-tie loop fails as SELF_INTERSECTING_PROFILE, located at its crossing (5, 5)', async () => {
    const err = await failure(() =>
      s.run(
        {
          op: 'profileFace',
          profile: {
            frame,
            outer: {
              kind: 'path',
              start: [0, 0],
              segments: [
                { kind: 'line', to: [10, 10] },
                { kind: 'line', to: [10, 0] },
                { kind: 'line', to: [0, 10] },
                { kind: 'line', to: [0, 0] },
              ],
            },
          },
        },
        [],
      ),
    );
    expect(err.code).toBe('INVALID_INPUT');
    expect(err.reason).toBe('SELF_INTERSECTING_PROFILE');
    expect(err.feature).toBe('profile');
    expect(err.message).toContain('crosses itself near (5.0000, 5.0000)');
  });

  it('a zero-length line fails as DEGENERATE_GEOMETRY and says what a zero-length segment means', async () => {
    const err = await failure(() =>
      s.run(
        {
          op: 'profileFace',
          profile: {
            frame,
            outer: {
              kind: 'path',
              start: [0, 0],
              segments: [
                { kind: 'line', to: [0, 0] },
                { kind: 'line', to: [5, 0] },
                { kind: 'line', to: [5, 5] },
                { kind: 'line', to: [0, 0] },
              ],
            },
          },
        },
        [],
      ),
    );
    expect(err.code).toBe('INVALID_INPUT');
    expect(err.reason).toBe('DEGENERATE_GEOMETRY');
    expect(err.likelyCause).toContain('no length');
  });

  it('an arc through three collinear points fails as DEGENERATE_GEOMETRY', async () => {
    const err = await failure(() =>
      s.run(
        {
          op: 'profileFace',
          profile: {
            frame,
            outer: {
              kind: 'path',
              start: [0, 0],
              segments: [
                { kind: 'arc', via: [5, 0], to: [10, 0] },
                { kind: 'line', to: [0, 0] },
              ],
            },
          },
        },
        [],
      ),
    );
    expect(err.code).toBe('INVALID_INPUT');
    expect(err.reason).toBe('DEGENERATE_GEOMETRY');
  });
});

describe('degenerate input', () => {
  it.each([
    ['zero x', { op: 'box', x: 0, y: 2, z: 3 }],
    ['negative x', { op: 'box', x: -1, y: 2, z: 3 }],
    ['NaN x', { op: 'box', x: Number.NaN, y: 2, z: 3 }],
    ['infinite x', { op: 'box', x: Number.POSITIVE_INFINITY, y: 2, z: 3 }],
  ] as const)('a box with %s is rejected as INVALID_INPUT before any kernel call', async (_label, op) => {
    const before = s.stats().liveHandles;
    const err = await failure(() => s.run(op, []));
    expect(err.code).toBe('INVALID_INPUT');
    expect(err.feature).toBe('box');
    expect(s.stats().liveHandles).toBe(before);
  });

  it('a zero extrusion distance is INVALID_INPUT and names the distance', async () => {
    const f = await s.run({ op: 'profileFace', profile: rectProfile(0, 0, 2, 3) }, []);
    const err = await failure(() => s.run({ op: 'extrude', mode: { kind: 'oneSide', distance: 0 } }, [f.shape]));
    expect(err.code).toBe('INVALID_INPUT');
    expect(err.message).toContain('distance');
  });

  it('a zero extrusion direction is DEGENERATE_GEOMETRY', async () => {
    const f = await s.run({ op: 'profileFace', profile: rectProfile(0, 0, 2, 3) }, []);
    const err = await failure(() =>
      s.run({ op: 'extrude', mode: { kind: 'oneSide', distance: 2, direction: [0, 0, 0] } }, [f.shape]),
    );
    expect(err.reason).toBe('DEGENERATE_GEOMETRY');
    expect(err.feature).toBe('extrude');
  });

  it('a zero revolve angle is INVALID_INPUT', async () => {
    const f = await s.run({ op: 'profileFace', profile: rectProfile(2, 0, 2, 3) }, []);
    const err = await failure(() =>
      s.run({ op: 'revolve', origin: [0, 0, 0], direction: [0, 0, 1], angle: 0 }, [f.shape]),
    );
    expect(err.code).toBe('INVALID_INPUT');
    expect(err.feature).toBe('revolve');
  });

  it('a zero fillet radius is INVALID_INPUT with an input cause, not the fillet-size cause', async () => {
    const box = await s.run({ op: 'box', x: 10, y: 10, z: 10 }, []);
    const err = await failure(() =>
      s.run({ op: 'fillet', radius: 0, edges: [{ input: 0, kind: 'edge', index: 0 }] }, [box.shape]),
    );
    expect(err.code).toBe('INVALID_INPUT');
    expect(err.likelyCause).toContain('outside the range');
  });
});

describe('unknown tokens', () => {
  it('a token that was never issued is UNKNOWN_TOKEN', async () => {
    const err = await failure(() => s.properties('nope:1' as ShapeToken));
    expect(err.code).toBe('UNKNOWN_TOKEN');
    expect(err.feature).toBe('session');
  });

  it('a released token is UNKNOWN_TOKEN for use, and its handle is gone from the count', async () => {
    const b = await s.run({ op: 'box', x: 1, y: 1, z: 1 }, []);
    const before = s.stats().liveHandles;
    await s.release(b.shape);
    expect(s.stats().liveHandles).toBeLessThan(before);
    const err = await failure(() => s.properties(b.shape));
    expect(err.code).toBe('UNKNOWN_TOKEN');
  });

  it('releasing a released token, or a token that was never issued, is a no-op (ADR-006)', async () => {
    const b = await s.run({ op: 'box', x: 1, y: 1, z: 1 }, []);
    await s.release(b.shape);
    const count = s.stats().liveHandles;
    await expect(s.release(b.shape)).resolves.toBeUndefined();
    await expect(s.release('nope:1' as ShapeToken)).resolves.toBeUndefined();
    expect(s.stats().liveHandles).toBe(count);
  });

  it('a token from another session is UNKNOWN_TOKEN', async () => {
    const other = await KernelSession.create({ sessionId: 'other-session' });
    try {
      const ob = await other.run({ op: 'box', x: 1, y: 1, z: 1 }, []);
      const err = await failure(() => s.properties(ob.shape));
      expect(err.code).toBe('UNKNOWN_TOKEN');
    } finally {
      other.disposeSync();
    }
  });
});

describe('kernel stays usable', () => {
  it('after a run of failures, a box still has its analytic volume and the handle count is what it was', async () => {
    const baseline = s.stats().liveHandles;
    await failure(() => s.run({ op: 'box', x: 0, y: 1, z: 1 }, []));
    await failure(() => s.run({ op: 'box', x: Number.NaN, y: 1, z: 1 }, []));
    const bogus = 'nope:0' as ShapeToken;
    await failure(() => s.run({ op: 'intersect' }, [bogus, bogus]));
    const b = await s.run({ op: 'box', x: 4, y: 5, z: 6 }, []);
    close(s.properties(b.shape).volume, 120, 1e-9);
    await s.release(b.shape);
    expect(s.stats().liveHandles).toBe(baseline);
  });
});

describe('faulty edges of a failing multi-edge fillet', () => {
  it('names the failing edge by its body position, not by its place in the request', async () => {
    const box = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const vertical = box.edges.find((e) => Math.abs(e.fingerprint.centroid[0]) < 1e-6 && Math.abs(e.fingerprint.centroid[1]) < 1e-6 && Math.abs((e.fingerprint.length ?? 0) - 10) < 1e-9)!;
    // A 20 mm top edge at (10, 0, 10): r = 11 is deeper than the 10 mm side faces it rounds.
    const topEdge = box.edges.find((e) => e.fingerprint.geom === 'line' && Math.abs(e.fingerprint.centroid[0] - 10) < 1e-6 && Math.abs(e.fingerprint.centroid[1]) < 1e-6 && Math.abs(e.fingerprint.centroid[2] - 10) < 1e-6)!;
    expect(topEdge.index).not.toBe(1);
    // The vertical edge is listed first, so the top edge is second in the request: its list index is 1.
    const err = await failure(() =>
      s.run(
        { op: 'fillet', radius: 11, edges: [vertical.index, topEdge.index].map((index) => ({ input: 0, kind: 'edge' as const, index })) },
        [box.shape],
      ),
    );
    expect(err.reason).toBe('FILLET_FAILED');
    expect(err.faultyEdges).toEqual([topEdge.index]);
  });

  it('a four-edge fillet that fails reports only requested edges, by body position, with no repeats', async () => {
    const box = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const topEdges = box.edges.filter((e) => e.fingerprint.geom === 'line' && Math.abs(e.fingerprint.centroid[2] - 10) < 1e-6 && Math.abs((e.fingerprint.length ?? 0) - 20) < 1e-6);
    // The four 20 mm edges on the top face: two along x, two along y.
    expect(topEdges.length).toBe(4);
    const err = await failure(() =>
      s.run({ op: 'fillet', radius: 11, edges: topEdges.map((e) => ({ input: 0, kind: 'edge' as const, index: e.index })) }, [box.shape]),
    );
    expect(err.reason).toBe('FILLET_FAILED');
    // Every reported position is one of the requested edges, and no position repeats.
    expect(err.faultyEdges).toBeDefined();
    expect(err.faultyEdges!.length).toBeGreaterThan(0);
    expect(new Set(err.faultyEdges).size).toBe(err.faultyEdges!.length);
    for (const p of err.faultyEdges!) expect(topEdges.map((e) => e.index)).toContain(p);
  });
});

describe('input checks added in review', () => {
  it('an extrusion direction lying in the profile plane is DEGENERATE_GEOMETRY and leaves no handle behind', async () => {
    const f = await s.run({ op: 'profileFace', profile: rectProfile(0, 0, 2, 3) }, []);
    const before = s.stats().liveHandles;
    const err = await failure(() =>
      s.run({ op: 'extrude', mode: { kind: 'oneSide', distance: 4, direction: [1, 0, 0] } }, [f.shape]),
    );
    expect(err.code).toBe('INVALID_INPUT');
    expect(err.reason).toBe('DEGENERATE_GEOMETRY');
    expect(err.message).toContain('profile plane');
    expect(s.stats().liveHandles).toBe(before);
  });

  it('an operation name the kernel does not know is INVALID_INPUT', async () => {
    const err = await failure(() => s.run({ op: 'explode' } as unknown as KernelOp, []));
    expect(err.code).toBe('INVALID_INPUT');
    expect(err.message).toContain('explode');
  });

  it('inputs that are not an array are INVALID_INPUT, not an internal error', async () => {
    const err = await failure(() => s.run({ op: 'cut' }, 'nope' as unknown as ShapeToken[]));
    expect(err.code).toBe('INVALID_INPUT');
    expect(err.reason).toBe('INVALID_INPUT');
  });

  it('a translation or profile coordinate beyond the 1e6 mm modelling limit is INVALID_INPUT', async () => {
    const b = await s.run({ op: 'box', x: 1, y: 1, z: 1 }, []);
    const far = await failure(() => s.run({ op: 'translate', x: 1e7, y: 0, z: 0 }, [b.shape]));
    expect(far.code).toBe('INVALID_INPUT');
    expect(far.message).toContain('1000000 mm');
    const profile = await failure(() =>
      s.run({ op: 'profileFace', profile: { ...rectProfile(0, 0, 2, 3), outer: { kind: 'path', start: [0, 0], segments: [
        { kind: 'line', to: [2e6, 0] }, { kind: 'line', to: [2e6, 3] }, { kind: 'line', to: [0, 3] }, { kind: 'line', to: [0, 0] } ] } } }, []),
    );
    expect(profile.code).toBe('INVALID_INPUT');
  });
});
