/**
 * P7-03b: the clearance is a diametral allowance on the whole profile (ISO 965 style). The profile moves radially by c/2: a
 * bolt's major, pitch and root are each smaller by c, a nut's minor, pitch and major each larger by c. The flank slope and
 * the flat widths do not change, so the flanks keep their angle.
 *
 * The hand values here are computed from that formula, not from the kernel: the groove's volume is n times the integral of
 * 2 pi r w(r) dr, where w(r) is the groove's full axial width at radius r and n = length / pitch (Pappus for a helicoid). A
 * bolt's turned-down shell is the annulus from its moved crest to the rod's surface.
 *
 * Mating: a bolt and a nut on one axis. The nut's groove is half a pitch from the bolt's (its groove centred on the bolt's
 * tooth). With clearance c the flanks are apart by c times the flank slope, measured across the flank normal; with zero
 * clearance they touch. Intersection and distance are measured on the kernel. Research: docs/notes/RESEARCH/R6_SWEEP_LOFT_THREAD_IMPORT.md.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { KernelSession } from '../src/session.js';
import type { ShapeToken } from '../src/contract.js';
import { threadGeometry } from '../src/thread.js';

let s: KernelSession;
beforeAll(async () => {
  s = await KernelSession.create();
});
afterAll(() => s.disposeSync());

const PI = Math.PI;

/** Simpson's rule of 2 pi r * (full width) over [r0, r1], times n turns. The Pappus value of the helical groove. */
function sweptVolume(r0: number, r1: number, halfWidth: (r: number) => number, n: number): number {
  const N = 4000;
  const h = (r1 - r0) / N;
  let sum = 0;
  for (let i = 0; i <= N; i++) {
    const r = r0 + i * h;
    const f = 2 * PI * r * 2 * halfWidth(r);
    sum += (i === 0 || i === N ? 1 : i % 2 === 1 ? 4 : 2) * f;
  }
  return ((sum * h) / 3) * n;
}

/**
 * The external groove's basic profile, ISO 68-1 with its flanks at 30 degrees: crest flat P/8 at the major, depth
 * 0.61343 P, so the root flat (at the minor) is P - P/8 - 2 depth tan 30 = P/6. Half widths: 7P/16 at the crest's base,
 * root flat over two.
 */
function externalFlank(d: number, P: number) {
  const R = d / 2;
  const depth = 0.61343 * P;
  const root0 = R - depth;
  const cHW = (7 * P) / 16;
  const rHW = (P - P / 8 - 2 * depth * Math.tan(Math.PI / 6)) / 2;
  return { R, root0, cHW, rHW, slope: (cHW - rHW) / (R - root0) };
}

/** Hand body volume of a rod (radius d/2, length L) with the external groove cut, clearance c (30-degree flanks). */
function externalBody(d: number, P: number, L: number, c: number): number {
  const f = externalFlank(d, P);
  const Rc = f.R - c / 2;
  const root = f.root0 - c / 2;
  const halfWidth = (r: number) => f.rHW + (r - root) * f.slope;
  const groove = sweptVolume(root, Rc, halfWidth, L / P);
  const shell = PI * (f.R * f.R - Rc * Rc) * L;
  return PI * f.R * f.R * L - groove - shell;
}

/** Hand body volume of a block of outer radius Ro with the bore (minor + c) and the internal groove cut, clearance c. */
function internalBody(d: number, P: number, L: number, c: number, Ro: number): number {
  const minor0 = (d - 1.08253 * P) / 2;
  const cHW = (3 * P) / 8;
  const rHW = P / 16;
  const slope = (cHW - rHW) / (minor0 - d / 2);
  const rm = minor0 + c / 2;
  const Dm = d / 2 + c / 2;
  const halfWidth = (r: number) => rHW + (r - Dm) * slope;
  const groove = sweptVolume(rm, Dm, halfWidth, L / P);
  return PI * (Ro * Ro - rm * rm) * L - groove;
}

async function cylinder(radius: number, height: number): Promise<ShapeToken> {
  return (await s.run({ op: 'cylinder', radius, height }, [])).shape;
}

async function grooveOf(kind: 'external' | 'internal', d: number, P: number, L: number, c: number, origin: [number, number, number]) {
  return (await s.run({ op: 'thread', kind, diameter: d, pitch: P, length: L, hand: 'right', clearance: c, origin, axis: [0, 0, 1] }, [])).shape;
}

/** The cut body from the kernel: a rod with the external groove, or a drilled block with the internal groove. */
async function cutVolume(kind: 'external' | 'internal', d: number, P: number, L: number, c: number, Ro: number): Promise<number> {
  if (kind === 'external') {
    const rod = await cylinder(d / 2, L);
    const g = await grooveOf('external', d, P, L, c, [0, 0, 0]);
    return (await s.run({ op: 'cut' }, [rod, g])).volume;
  }
  const block = await cylinder(Ro, L);
  const boreRaw = await cylinder((d - 1.08253 * P) / 2 + c / 2, L + 2);
  const bore = (await s.run({ op: 'translate', x: 0, y: 0, z: -1 }, [boreRaw])).shape;
  const drilled = (await s.run({ op: 'cut' }, [block, bore])).shape;
  const g = await grooveOf('internal', d, P, L, c, [0, 0, 0]);
  return (await s.run({ op: 'cut' }, [drilled, g])).volume;
}

const SIZES = [
  { name: 'M6x1', d: 6, P: 1, L: 12, Ro: 5 },
  { name: 'M3x0.5', d: 3, P: 0.5, L: 12, Ro: 2.5 },
];

describe.each(SIZES)('$name: the cut body against the hand value from the formula, within 0.5 %', ({ d, P, L, Ro }) => {
  for (const c of [0, 0.2]) {
    it(`external, clearance ${c}: the rod less the groove and the turned-down shell`, async () => {
      const kernel = await cutVolume('external', d, P, L, c, Ro);
      const hand = externalBody(d, P, L, c);
      expect(Math.abs(kernel - hand) / hand).toBeLessThan(0.005);
      if (c === 0 && d === 6) expect(hand).toBeCloseTo(272.737, 2);
    });
    it(`internal, clearance ${c}: the block less the bore (minor + c) and the groove`, async () => {
      const kernel = await cutVolume('internal', d, P, L, c, Ro);
      const hand = internalBody(d, P, L, c, Ro);
      expect(Math.abs(kernel - hand) / hand).toBeLessThan(0.005);
    });
  }
});

/**
 * Bolt and nut on one axis, M6x1, two turns. The bolt is a rod of radius 3, 2 mm long, its groove from z = 0. The nut is a
 * block of outer radius 5, from z = -1 to 3, with the bore (minor + c) and a groove from z = nutGrooveZ. The nut's groove is
 * half a pitch from the bolt's when nutGrooveZ = -1.5, and the same as the bolt's when nutGrooveZ = 0.
 */
async function boltAndNut(c: number, nutGrooveZ: number): Promise<{ bolt: ShapeToken; nut: ShapeToken }> {
  const d = 6;
  const P = 1;
  const rod = await cylinder(d / 2, 2);
  const boltGroove = await grooveOf('external', d, P, 2, c, [0, 0, 0]);
  const bolt = (await s.run({ op: 'cut' }, [rod, boltGroove])).shape;
  const blockRaw = await cylinder(5, 4);
  const block = (await s.run({ op: 'translate', x: 0, y: 0, z: -1 }, [blockRaw])).shape;
  const boreRaw = await cylinder((d - 1.08253 * P) / 2 + c / 2, 6);
  const bore = (await s.run({ op: 'translate', x: 0, y: 0, z: -1.5 }, [boreRaw])).shape;
  const drilled = (await s.run({ op: 'cut' }, [block, bore])).shape;
  const nutGroove = await grooveOf('internal', d, P, 5, c, [0, 0, nutGrooveZ]);
  const nut = (await s.run({ op: 'cut' }, [drilled, nutGroove])).shape;
  return { bolt, nut };
}

/**
 * The smallest distance between the two bodies' boundaries, face to face. Pairs whose centroids are more than 3 mm apart are
 * skipped: the nearest points of two faces that are that far apart cannot be the nearest points of the bodies here.
 */
function minFaceDistance(bolt: ShapeToken, nut: ShapeToken): number {
  const fa = s.describe(bolt).faces;
  const fb = s.describe(nut).faces;
  let best = Number.POSITIVE_INFINITY;
  for (const a of fa) {
    for (const b of fb) {
      const p = a.fingerprint.centroid;
      const q = b.fingerprint.centroid;
      if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > 3) continue;
      best = Math.min(best, s.distance(bolt, 'face', a.index, nut, 'face', b.index));
    }
  }
  return best;
}

async function intersectionVolume(bolt: ShapeToken, nut: ShapeToken): Promise<number> {
  try {
    return (await s.run({ op: 'intersect' }, [bolt, nut])).volume;
  } catch {
    // An empty intersection is refused by the kernel as an empty result: that is zero volume.
    return 0;
  }
}

/**
 * The gap across the flank normal: each flank moves c/2 radially, so the two are c apart radially, which is c sin 30 along
 * the flank normal for a 30 degree flank. The nearest measured faces agree with it.
 */
function flankNormalGap(c: number): number {
  return c * Math.sin(Math.PI / 6);
}

/**
 * The angle, in degrees, between a flank face's normal and the axis (z). A flank at 30 degrees to the radial line has its
 * normal at 30 degrees to the axis (the normal is perpendicular to the flank line, and the flank line is 30 from radial).
 */
function flankAngleToAxisDeg(normal: readonly number[]): number {
  const len = Math.hypot(normal[0]!, normal[1]!, normal[2]!);
  return (Math.acos(Math.min(1, Math.abs(normal[2]!) / len)) * 180) / Math.PI;
}

describe('bolt and nut: the clearance is the gap, and zero clearance touches', () => {
  it('M6x1 with 0.2 mm: the bolt and nut do not intersect, and the nearest faces are the flank gap apart', async () => {
    const { bolt, nut } = await boltAndNut(0.2, -1.5);
    expect(await intersectionVolume(bolt, nut)).toBeLessThan(1e-6);
    const gap = minFaceDistance(bolt, nut);
    expect(Math.abs(gap - flankNormalGap(0.2)) / flankNormalGap(0.2)).toBeLessThan(0.02);
    s.releaseSync(bolt);
    s.releaseSync(nut);
  }, 240_000);

  it('M6x1 with zero clearance: the bolt and nut touch (no intersection, no gap)', async () => {
    const { bolt, nut } = await boltAndNut(0, -1.5);
    expect(await intersectionVolume(bolt, nut)).toBeLessThan(1e-6);
    expect(minFaceDistance(bolt, nut)).toBeLessThan(1e-6);
    s.releaseSync(bolt);
    s.releaseSync(nut);
  }, 240_000);

  it('the same origin for both grooves does not mate: the nut groove on the bolt tooth overlaps it (the phase is half a pitch)', async () => {
    const { bolt, nut } = await boltAndNut(0.2, 0);
    expect(await intersectionVolume(bolt, nut)).toBeGreaterThan(1);
    s.releaseSync(bolt);
    s.releaseSync(nut);
  }, 240_000);
});

describe('the flank angle is 30 degrees, on the profile and on the real solid', () => {
  it('the external and internal profiles have flanks at 30 degrees (the profile points)', () => {
    for (const kind of ['external', 'internal'] as const) {
      const g = threadGeometry({ kind, diameter: 6, pitch: 1, length: 12, hand: 'right' }).groove;
      const angle = (Math.atan(Math.abs((g.coverHalfWidth - g.rootHalfWidth) / (g.coverRadius - g.rootRadius))) * 180) / Math.PI;
      expect(Math.abs(angle - 30), kind).toBeLessThan(0.01);
    }
  });

  it('the external root flat is P/6 for M6x1 (P - P/8 - 2 * 0.61343 P tan 30); the internal groove is P/8 wide at the major', () => {
    const e = threadGeometry({ kind: 'external', diameter: 6, pitch: 1, length: 12, hand: 'right' }).groove;
    expect(2 * e.rootHalfWidth).toBeCloseTo(1 / 6, 4);
    const i = threadGeometry({ kind: 'internal', diameter: 6, pitch: 1, length: 12, hand: 'right' }).groove;
    expect(i.rootHalfWidth * 2).toBeCloseTo(1 / 8, 9); // internal major flat P/8
  });

  it('a flank face of the real external groove: its normal makes 30 degrees with the radial line', async () => {
    const token = await grooveOf('external', 6, 1, 12, 0, [0, 0, 0]);
    const faces = s.describe(token).faces;
    const flanks = faces.filter((f) => f.fingerprint.geom !== 'plane' && f.fingerprint.geom !== 'cylinder');
    expect(flanks.length).toBeGreaterThan(0);
    for (const f of flanks.slice(0, 4)) {
      const m = s.measure(token, 'face', f.index);
      if (m.kind !== 'face') throw new Error('not a face');
      expect(Math.abs(flankAngleToAxisDeg(m.normal) - 30), `flank ${f.index}`).toBeLessThan(0.3);
    }
    s.releaseSync(token);
  });

  it('the real cut of the external M6x1 at 0 mm is the 30-degree formula value, 272.737 mm3', async () => {
    const cut = await cutVolume('external', 6, 1, 12, 0, 5);
    expect(Math.abs(cut - 272.737) / 272.737).toBeLessThan(0.005);
  });
});

