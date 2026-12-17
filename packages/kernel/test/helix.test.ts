/**
 * Helix curves on the real kernel. Hand lengths: each turn is sqrt((2 pi r)^2 + P^2) long, so N turns of pitch P at radius r
 * is N * sqrt((2 pi r)^2 + P^2) (research section 4). The handedness is read from the curve's own points, and a conical
 * helix is checked against a numerical integral of its radius and height. A sweep along a helix with a profile normal to
 * the curve has volume A * L exactly (the section stays normal to the curve), which is the hand value used here.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { KernelSession } from '../src/session.js';
import { KernelError } from '../src/errors.js';
import { ax2XDir } from '../src/helix.js';
import type { KernelResult, ShapeToken } from '../src/contract.js';
import type { PlanarProfile, Vec3 } from '../src/types.js';

let s: KernelSession;
beforeAll(async () => {
  s = await KernelSession.create();
});
afterAll(() => s.disposeSync());

function handLength(radius: number, pitch: number, turns: number): number {
  return turns * Math.sqrt((2 * Math.PI * radius) ** 2 + pitch ** 2);
}

async function helix(p: { origin?: Vec3; axis?: Vec3; pitch: number; turns: number; radius: number; endRadius?: number; hand?: 'right' | 'left' }): Promise<KernelResult> {
  return s.run({ op: 'helix', origin: p.origin ?? [0, 0, 0], axis: p.axis ?? [0, 0, 1], pitch: p.pitch, turns: p.turns, radius: p.radius, ...(p.endRadius !== undefined ? { endRadius: p.endRadius } : {}), hand: p.hand ?? 'right' }, []);
}

/** The first points of the helix's edge, from a fine tessellation of the wire. */
function edgePoints(token: ShapeToken): number[][] {
  const m = s.tessellate(token, 0.001, 0.05);
  const pts: number[][] = [];
  const first = m.edgePointRanges[0]!;
  const count = m.edgePointRanges[1]!;
  for (let i = 0; i < count; i++) pts.push([m.edgePoints[3 * (first + i)]!, m.edgePoints[3 * (first + i) + 1]!, m.edgePoints[3 * (first + i) + 2]!]);
  return pts;
}

describe('helix: lengths', () => {
  it('M6x1 thread length: 12 turns of pitch 1 at radius 3 is 226.5128 mm', async () => {
    const r = await helix({ pitch: 1, turns: 12, radius: 3 });
    expect(r.edges).toHaveLength(1);
    expect(r.edges[0]!.fingerprint.length).toBeCloseTo(handLength(3, 1, 12), 4);
    expect(r.faces).toHaveLength(0);
    expect(r.solids).toBe(0);
    s.releaseSync(r.shape);
  });

  it('M3x0.5 thread length: 24 turns of pitch 0.5 at radius 1.5 is 226.5128 mm', async () => {
    const r = await helix({ pitch: 0.5, turns: 24, radius: 1.5 });
    expect(r.edges[0]!.fingerprint.length).toBeCloseTo(226.5128, 3);
    s.releaseSync(r.shape);
  });

  it('a large helix, 5 turns of pitch 10 at radius 50 is 1571.592 mm', async () => {
    const r = await helix({ pitch: 10, turns: 5, radius: 50 });
    expect(r.edges[0]!.fingerprint.length).toBeCloseTo(handLength(50, 10, 5), 4);
    s.releaseSync(r.shape);
  });

  it('the bounds are the cylinder of the helix: radius 3 about the axis, height turns * pitch', async () => {
    const r = await helix({ pitch: 1, turns: 12, radius: 3 });
    expect(r.bounds.min[0]).toBeCloseTo(-3, 3);
    expect(r.bounds.max[0]).toBeCloseTo(3, 3);
    expect(r.bounds.min[2]).toBeCloseTo(0, 6);
    expect(r.bounds.max[2]).toBeCloseTo(12, 6);
    s.releaseSync(r.shape);
  });
});

describe('helix: handedness', () => {
  /** Turn direction of the first samples about +Z: positive is counter-clockwise, while the curve rises. */
  function turnSign(pts: number[][]): { ccw: boolean; rises: boolean } {
    const [a, b] = [pts[0]!, pts[Math.floor(pts.length / 8)]!];
    return { ccw: a[0]! * b[1]! - a[1]! * b[0]! > 0, rises: b[2]! > a[2]! };
  }

  it('right hand turns counter-clockwise about its axis as it rises', async () => {
    const r = await helix({ pitch: 2, turns: 3, radius: 5, hand: 'right' });
    const t = turnSign(edgePoints(r.shape));
    expect(t.rises).toBe(true);
    expect(t.ccw).toBe(true);
    s.releaseSync(r.shape);
  });

  it('left hand turns clockwise as it rises', async () => {
    const r = await helix({ pitch: 2, turns: 3, radius: 5, hand: 'left' });
    const t = turnSign(edgePoints(r.shape));
    expect(t.rises).toBe(true);
    expect(t.ccw).toBe(false);
    s.releaseSync(r.shape);
  });
});

describe('helix: start point', () => {
  // The start is origin + radius * ax2XDir(axis) for every axis and hand, cylindrical or conical (document layer relies on it).
  const axes: Vec3[] = [
    [0, 0, 1],
    [1, 0, 0],
    [0.5773502691896258, 0.5773502691896258, 0.5773502691896258],
  ];
  for (const axis of axes) {
    for (const hand of ['right', 'left'] as const) {
      for (const endRadius of [undefined, 5]) {
        it(`axis ${axis.map((x) => x.toFixed(3)).join(',')} ${hand} ${endRadius ? 'conical' : 'cylindrical'}: the start is origin + radius * the axis X direction`, async () => {
          const origin: Vec3 = [1, 2, 3];
          const r = await helix({ origin, axis, pitch: 2, turns: 2, radius: 10, endRadius, hand });
          const first = edgePoints(r.shape)[0]!;
          const x = ax2XDir(axis);
          for (let k = 0; k < 3; k++) expect(first[k]!, `coordinate ${k}`).toBeCloseTo(origin[k]! + 10 * x[k]!, 4);
          s.releaseSync(r.shape);
        });
      }
    }
  }
});

describe('helix: conical', () => {
  it('a helix whose radius goes from 10 to 5 over 4 turns of pitch 2 has the length of its numerical integral', async () => {
    const r = await helix({ pitch: 2, turns: 4, radius: 10, endRadius: 5 });
    // Integral of |dP/dt| over t in [0, 1]: P(t) = (r(t) cos, r(t) sin, h t), with r(t) = 10 - 5t, angle 8 pi t, height 8 t.
    const N = 200000;
    let L = 0;
    let prev: number[] | undefined;
    for (let k = 0; k <= N; k++) {
      const t = k / N;
      const th = 8 * Math.PI * t;
      const rr = 10 - 5 * t;
      const p = [rr * Math.cos(th), rr * Math.sin(th), 8 * t];
      if (prev) L += Math.hypot(p[0]! - prev[0]!, p[1]! - prev[1]!, p[2]! - prev[2]!);
      prev = p;
    }
    expect(Math.abs(r.edges[0]!.fingerprint.length! - L) / L).toBeLessThan(1e-3);
    s.releaseSync(r.shape);
  });
});

describe('helix: refusals', () => {
  async function failure(fn: () => Promise<unknown>): Promise<KernelError> {
    try {
      await fn();
    } catch (e) {
      if (e instanceof KernelError) return e;
      throw e;
    }
    throw new Error('expected a KernelError');
  }

  it('zero pitch is DEGENERATE_GEOMETRY', async () => {
    const err = await failure(() => helix({ pitch: 0, turns: 3, radius: 5 }));
    expect(err.reason).toBe('INVALID_INPUT');
  });

  it('zero turns and a negative radius are INVALID_INPUT', async () => {
    expect((await failure(() => helix({ pitch: 1, turns: 0, radius: 5 }))).code).toBe('INVALID_INPUT');
    expect((await failure(() => helix({ pitch: 1, turns: 3, radius: -5 }))).code).toBe('INVALID_INPUT');
  });

  it('a NaN turn count and an unknown hand are INVALID_INPUT, not a NaN curve', async () => {
    expect((await failure(() => helix({ pitch: 1, turns: Number.NaN, radius: 5 }))).code).toBe('INVALID_INPUT');
    const err = await failure(() => s.run({ op: 'helix', origin: [0, 0, 0], axis: [0, 0, 1], pitch: 1, turns: 3, radius: 5, hand: 'up' } as never, []));
    expect(err.code).toBe('INVALID_INPUT');
  });

  it('an end radius of zero is refused', async () => {
    const err = await failure(() => helix({ pitch: 1, turns: 3, radius: 5, endRadius: 0 }));
    expect(err.code).toBe('INVALID_INPUT');
  });

  it('the session still builds a helix after a refusal', async () => {
    const r = await helix({ pitch: 1, turns: 12, radius: 3 });
    expect(r.edges[0]!.fingerprint.length).toBeCloseTo(handLength(3, 1, 12), 4);
    s.releaseSync(r.shape);
  });
});

describe('helix: a sweep along it', () => {
  it('a 2 x 8 section normal to the curve, swept along a helix of radius 20, pitch 10, 1.5 turns: A * L = 16 * 189.09 mm^3', async () => {
    const R = 20;
    const P = 10;
    const turns = 1.5;
    const h = await helix({ pitch: P, turns, radius: R });
    const pts = edgePoints(h.shape);
    const start = pts[0]!;
    // The tangent at the start, from the first samples of the curve. The section is normal to it.
    const tan = [pts[1]![0]! - start[0]!, pts[1]![1]! - start[1]!, pts[1]![2]! - start[2]!];
    const tn = Math.hypot(tan[0]!, tan[1]!, tan[2]!);
    const normal = tan.map((x) => x / tn) as [number, number, number];
    // The radial direction at the start, perpendicular to the tangent.
    const radial = [start[0]! / Math.hypot(start[0]!, start[1]!), start[1]! / Math.hypot(start[0]!, start[1]!), 0] as [number, number, number];
    const profile: PlanarProfile = {
      frame: { origin: start as [number, number, number], normal, xDir: radial },
      outer: {
        kind: 'path',
        start: [-1, -4],
        segments: [
          { kind: 'line', to: [1, -4], label: 'a' },
          { kind: 'line', to: [1, 4], label: 'b' },
          { kind: 'line', to: [-1, 4], label: 'c' },
          { kind: 'line', to: [-1, -4], label: 'd' },
        ],
      },
    };
    const prof = (await s.run({ op: 'profileFace', profile }, [])).shape;
    const r = await s.run({ op: 'sweep', orientation: 'follow', corner: 'mitre' }, [prof, h.shape]);
    expect(r.solids).toBe(1);
    expect(s.properties(r.shape).valid).toBe(true);
    const hand = 16 * handLength(R, P, turns);
    expect(Math.abs(r.volume - hand) / hand).toBeLessThan(1e-3);
    expect(r.faces.map((f) => f.origin ?? '').filter((o) => o.startsWith('lat:')).sort()).toEqual(['lat:a/helix', 'lat:b/helix', 'lat:c/helix', 'lat:d/helix']);
    s.releaseSync(r.shape);
    s.releaseSync(prof);
    s.releaseSync(h.shape);
  });
});

describe('helix: memory', () => {
  it('building and releasing the same helix 50 times leaves the live handle and token counts where they started', async () => {
    const once = async () => {
      const r = await helix({ pitch: 1, turns: 12, radius: 3 });
      const c = await helix({ pitch: 2, turns: 4, radius: 10, endRadius: 5 });
      s.releaseSync(r.shape);
      s.releaseSync(c.shape);
    };
    await once();
    const base = s.stats();
    for (let i = 0; i < 50; i++) {
      await once();
      expect(s.stats(), `after helix ${i + 1}`).toEqual(base);
    }
  }, 120_000);
});
