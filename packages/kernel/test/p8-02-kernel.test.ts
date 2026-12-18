// P8-02 kernel operations: offsetFaces (thicken of a solid's faces), thickenSheet (thicken of a sheet body), draft and chainSheet
// (the sheet a rib or a surface is made of). Each one is checked against hand values on a box (40 x 20 x 10) and an L-shape
// (600 mm^2 of plan, 10 mm tall), and the degenerate inputs are refused with a typed error. Every test repeats its operation and
// checks that the session holds the same tokens and library handles as before, so no kernel object is left behind.
import { describe, expect, it } from 'vitest';
import { KernelSession } from '../src/session.js';
import { KernelError } from '../src/errors.js';
import type { KernelResult, SubshapeAddr } from '../src/contract.js';
import type { PlanarProfile, Vec3 } from '../src/types.js';

const frameXY = { origin: [0, 0, 0] as Vec3, xDir: [1, 0, 0] as Vec3, normal: [0, 0, 1] as Vec3 };

/** An L-shape in plan: 40 x 10 along the bottom and 20 x 10 up the left side, 600 mm^2 in all. */
const L_PLAN: PlanarProfile = {
  frame: frameXY,
  outer: {
    kind: 'path',
    start: [0, 0],
    segments: [
      { kind: 'line', to: [40, 0] },
      { kind: 'line', to: [40, 10] },
      { kind: 'line', to: [20, 10] },
      { kind: 'line', to: [20, 20] },
      { kind: 'line', to: [0, 20] },
      { kind: 'line', to: [0, 0] },
    ],
  },
};

const BOX_VOLUME = 40 * 20 * 10;
const L_VOLUME = 600 * 10;

function close(actual: number, expected: number, relTol = 1e-6): void {
  const tol = Math.max(1e-6, Math.abs(expected) * relTol);
  expect(Math.abs(actual - expected), `expected ${expected}, got ${actual}`).toBeLessThanOrEqual(tol);
}

async function box(k: KernelSession, x = 40, y = 20, z = 10): Promise<KernelResult> {
  return k.run({ op: 'box', x, y, z } as never, []);
}

async function extrudedL(k: KernelSession, depth = 10): Promise<KernelResult> {
  const face = await k.run({ op: 'profileFace', profile: L_PLAN } as never, []);
  const body = await k.run({ op: 'extrude', mode: { kind: 'oneSide', distance: depth } } as never, [face.shape]);
  await k.release(face.shape);
  return body;
}

/** The index of the one face whose centroid and geometry match. Throws when none or several match. */
function faceAt(r: KernelResult, centroid: Vec3, geom = 'plane'): number {
  const hits = r.faces
    .map((f, i) => ({ f, i }))
    .filter(({ f }) => f.fingerprint.geom === geom && f.fingerprint.centroid.every((c, j) => Math.abs(c - centroid[j]!) < 1e-6));
  if (hits.length !== 1) throw new Error(`expected one ${geom} face at ${centroid.join(',')}, found ${hits.length}`);
  return hits[0]!.i;
}

function addr(index: number): SubshapeAddr {
  return { input: 0, kind: 'face', index };
}

/** The outward normal of a face, read from the kernel's measurement of it (which a plane's normal is). */
function normalOf(k: KernelSession, token: string, index: number): Vec3 {
  const m = k.measure(token, 'face', index);
  if (m.kind !== 'face') throw new Error(`sub-shape ${index} is not a face`);
  return m.normal;
}

describe('P8-02 kernel: offsetFaces (thicken of a solid face)', () => {
  it('moving the top of a box out by 2 mm adds its area times 2: 9600 mm^3, and the box stays one valid solid', async () => {
    const k = await KernelSession.create();
    const b = await box(k);
    const top = faceAt(b, [20, 10, 10]);
    const r = await k.run({ op: 'offsetFaces', faces: [addr(top)], distance: 2 } as never, [b.shape]);
    close(k.properties(r.shape).volume, BOX_VOLUME + 800 * 2);
    expect(r.solids).toBe(1);
    expect(k.properties(r.shape).valid).toBe(true);
    expect(r.faces.length).toBe(6);
    // The moved top is the result face at z = 12, and the history names it as the replacement of the input top.
    const moved = faceAt(r, [20, 10, 12]);
    expect(r.history.some((m) => m.from.kind === 'face' && m.from.index === top && m.to.some((t) => t.kind === 'face' && t.index === moved))).toBe(true);
    // Every face of the box survives an offset as the same face, so each input face is 'modified' (not a new face), and keeps its name.
    const faceRelations = r.history.filter((m) => m.from.kind === 'face');
    expect(faceRelations.length).toBe(6);
    expect(faceRelations.every((m) => m.relation === 'modified' && m.to.length === 1)).toBe(true);
  });

  it('moving the top of a box in by 2 mm removes its area times 2: 6400 mm^3', async () => {
    const k = await KernelSession.create();
    const b = await box(k);
    const r = await k.run({ op: 'offsetFaces', faces: [addr(faceAt(b, [20, 10, 10]))], distance: -2 } as never, [b.shape]);
    close(k.properties(r.shape).volume, BOX_VOLUME - 800 * 2);
    expect(k.properties(r.shape).valid).toBe(true);
  });

  it('an L-shape side wall moved out by 3 mm adds its 200 mm^2 times 3 (the wall at x = 0)', async () => {
    const k = await KernelSession.create();
    const l = await extrudedL(k);
    close(k.properties(l.shape).volume, L_VOLUME);
    const wall = faceAt(l, [0, 10, 5]);
    const r = await k.run({ op: 'offsetFaces', faces: [addr(wall)], distance: 3 } as never, [l.shape]);
    close(k.properties(r.shape).volume, L_VOLUME + 200 * 3);
    expect(k.properties(r.shape).valid).toBe(true);
  });

  it('a distance that runs past the body (the top of a 10 mm box moved in by 12) is refused with a typed error that names the feature', async () => {
    const k = await KernelSession.create();
    const b = await box(k);
    const top = faceAt(b, [20, 10, 10]);
    const err = await k.run({ op: 'offsetFaces', faces: [addr(top)], distance: -12 } as never, [b.shape]).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(KernelError);
    const ke = err as KernelError;
    expect(ke.code).toBe('FAILED_OPERATION');
    expect(ke.feature).toBe('offsetFaces');
    expect(ke.likelyCause.length).toBeGreaterThan(0);
  });

  it('a zero distance is refused as degenerate input, and a face that is not there is refused as invalid input', async () => {
    const k = await KernelSession.create();
    const b = await box(k);
    await expect(k.run({ op: 'offsetFaces', faces: [addr(0)], distance: 0 } as never, [b.shape])).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(k.run({ op: 'offsetFaces', faces: [addr(99)], distance: 2 } as never, [b.shape])).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('repeating the offset ten times leaves the session with the same tokens and library handles', async () => {
    const k = await KernelSession.create();
    const b = await box(k);
    const before = k.stats();
    const top = faceAt(b, [20, 10, 10]);
    for (let i = 0; i < 10; i++) {
      const r = await k.run({ op: 'offsetFaces', faces: [addr(top)], distance: 2 } as never, [b.shape]);
      close(k.properties(r.shape).volume, BOX_VOLUME + 1600);
      await k.release(r.shape);
    }
    expect(k.stats()).toEqual({ tokens: before.tokens, liveHandles: before.liveHandles });
  });
});

describe('P8-02 kernel: thickenSheet (thicken of a sheet body)', () => {
  /** The open L chain (two lines, 40 mm then 20 mm) swept 10 mm up. */
  async function lSheet(k: KernelSession, depth: Vec3 = [0, 0, 10]): Promise<KernelResult> {
    return k.run({
      op: 'chainSheet',
      start: [0, 0, 0],
      segments: [
        { kind: 'line', to: [40, 0, 0], label: 'a' },
        { kind: 'line', to: [40, 20, 0], label: 'b' },
      ],
      depth,
    } as never, []);
  }

  it('a 2 mm thickness on the L sheet makes a solid with 1231.4 mm^3 on the right of the chain (the outside of the corner)', async () => {
    const k = await KernelSession.create();
    const s = await lSheet(k);
    const t = await k.run({ op: 'thickenSheet', thickness: 2 } as never, [s.shape]);
    // The strips 2 mm wide on each leg (800 + 400) less the 2 x 2 mm square they share at the inner corner, plus the quarter disc of
    // radius 2 at the outer corner, which is pi x 10 mm tall: 1200 + 10 pi.
    close(k.properties(t.shape).volume, 1200 + 10 * Math.PI, 1e-6);
    expect(t.bounds.min[1]).toBeCloseTo(-2, 6);
    expect(t.bounds.max[0]).toBeCloseTo(42, 6);
    expect(k.properties(t.shape).valid).toBe(true);
  });

  it('a -2 mm thickness on the same sheet goes to the other side: 1160 mm^3, inside the box of the sheet', async () => {
    const k = await KernelSession.create();
    const s = await lSheet(k);
    const t = await k.run({ op: 'thickenSheet', thickness: -2 } as never, [s.shape]);
    close(k.properties(t.shape).volume, 1200 - 40);
    expect(t.bounds.min[1]).toBeCloseTo(0, 6);
    expect(t.bounds.max[0]).toBeCloseTo(40, 6);
  });

  it('an arc in the chain: 2 mm either way gives 1491.15 and 1365.49 mm^3 (depth +10 mm)', async () => {
    const k = await KernelSession.create();
    const s = await k.run({
      op: 'chainSheet',
      start: [0, 0, 0],
      segments: [
        { kind: 'line', to: [40, 0, 0], label: 'a' },
        { kind: 'arc', via: [50, 10, 0], to: [40, 20, 0], label: 'b' },
      ],
      depth: [0, 0, 10],
    } as never, []);
    const plus = await k.run({ op: 'thickenSheet', thickness: 2 } as never, [s.shape]);
    const minus = await k.run({ op: 'thickenSheet', thickness: -2 } as never, [s.shape]);
    close(k.properties(plus.shape).volume, 1491.15, 1e-4);
    close(k.properties(minus.shape).volume, 1365.49, 1e-4);
  });

  it('a zero thickness is refused as degenerate input', async () => {
    const k = await KernelSession.create();
    const s = await lSheet(k);
    await expect(k.run({ op: 'thickenSheet', thickness: 0 } as never, [s.shape])).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('repeating the thickening ten times leaves the session with the same tokens and library handles', async () => {
    const k = await KernelSession.create();
    const s = await lSheet(k);
    const before = k.stats();
    for (let i = 0; i < 10; i++) {
      const t = await k.run({ op: 'thickenSheet', thickness: 2 } as never, [s.shape]);
      await k.release(t.shape);
    }
    expect(k.stats()).toEqual({ tokens: before.tokens, liveHandles: before.liveHandles });
  });
});

describe('P8-02 kernel: draft (tilt the walls of a box about a pull direction)', () => {
  /** The four side walls of a 40 x 20 x 10 box: faces whose centroid lies between the bottom and the top. */
  function walls(r: KernelResult): SubshapeAddr[] {
    return r.faces
      .map((f, i) => ({ f, i }))
      .filter(({ f }) => f.fingerprint.geom === 'plane' && f.fingerprint.centroid[2] > 0.1 && f.fingerprint.centroid[2] < 9.9)
      .map(({ i }) => addr(i));
  }

  it('a 5 degree draft on the four walls, pulled up Z with the neutral plane at the bottom: the top shrinks, volume 7485.27 mm^3 (Simpson rule for the quadratic section)', async () => {
    const k = await KernelSession.create();
    const b = await box(k);
    const angle = (5 * Math.PI) / 180;
    const d = await k.run({ op: 'draft', faces: walls(b), angle, direction: [0, 0, 1], neutral: { origin: [0, 0, 0], normal: [0, 0, 1] } } as never, [b.shape]);
    // Each wall leans in by z * tan(angle) at height z, so the section at height z is (40 - 2 z t)(20 - 2 z t), a quadratic in z.
    // Simpson's rule integrates a quadratic exactly: V = h/6 (A(0) + 4 A(h/2) + A(h)).
    const t = Math.tan(angle);
    const area = (z: number) => (40 - 2 * z * t) * (20 - 2 * z * t);
    close(k.properties(d.shape).volume, (10 / 6) * (area(0) + 4 * area(5) + area(10)), 1e-6);
    expect(k.properties(d.shape).valid).toBe(true);
    expect(d.solids).toBe(1);
  });

  it('a drafted wall is tilted by the angle: its normal has a vertical part of sin(5 degrees), where it was horizontal before', async () => {
    const k = await KernelSession.create();
    const b = await box(k);
    const wallsBefore = walls(b);
    // Before: every wall is vertical.
    for (const w of wallsBefore) expect(Math.abs(normalOf(k, b.shape, w.index)[2])).toBeLessThan(1e-9);
    const d = await k.run({ op: 'draft', faces: wallsBefore, angle: (5 * Math.PI) / 180, direction: [0, 0, 1], neutral: { origin: [0, 0, 0], normal: [0, 0, 1] } } as never, [b.shape]);
    const tilted = d.faces
      .map((_, i) => i)
      .filter((i) => d.faces[i]!.fingerprint.geom === 'plane' && d.faces[i]!.fingerprint.centroid[2] > 0.1 && d.faces[i]!.fingerprint.centroid[2] < 9.9);
    expect(tilted.length).toBe(4);
    for (const i of tilted) {
      const n = normalOf(k, d.shape, i);
      expect(Math.abs(Math.abs(n[2]) - Math.sin((5 * Math.PI) / 180))).toBeLessThan(1e-6);
    }
  });

  it('a face parallel to the pull (the top, with the pull up Z) is refused as a draft the kernel cannot build', async () => {
    const k = await KernelSession.create();
    const b = await box(k);
    const top = faceAt(b, [20, 10, 10]);
    const err = await k
      .run({ op: 'draft', faces: [addr(top)], angle: 0.05, direction: [0, 0, 1], neutral: { origin: [0, 0, 0], normal: [0, 0, 1] } } as never, [b.shape])
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(err).toBeInstanceOf(KernelError);
    expect((err as KernelError).feature).toBe('draft');
    expect((err as KernelError).likelyCause.length).toBeGreaterThan(0);
  });

  it('an angle of zero, or of 90 degrees or more, is refused as invalid input', async () => {
    const k = await KernelSession.create();
    const b = await box(k);
    const faces = walls(b);
    const neutral = { origin: [0, 0, 0] as Vec3, normal: [0, 0, 1] as Vec3 };
    await expect(k.run({ op: 'draft', faces, angle: 0, direction: [0, 0, 1], neutral } as never, [b.shape])).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(k.run({ op: 'draft', faces, angle: Math.PI / 2, direction: [0, 0, 1], neutral } as never, [b.shape])).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('repeating the draft ten times leaves the session with the same tokens and library handles', async () => {
    const k = await KernelSession.create();
    const b = await box(k);
    const before = k.stats();
    const faces = walls(b);
    for (let i = 0; i < 10; i++) {
      const d = await k.run({ op: 'draft', faces, angle: (5 * Math.PI) / 180, direction: [0, 0, 1], neutral: { origin: [0, 0, 0], normal: [0, 0, 1] } } as never, [b.shape]);
      await k.release(d.shape);
    }
    expect(k.stats()).toEqual({ tokens: before.tokens, liveHandles: before.liveHandles });
  });
});

describe('P8-02 kernel: chainSheet (a sheet along a chain of segments, depth by a vector)', () => {
  it('an open L chain swept 10 mm: two faces named lat:a and lat:b, area 600 mm^2, no volume, no solid', async () => {
    const k = await KernelSession.create();
    const s = await k.run({
      op: 'chainSheet',
      start: [0, 0, 0],
      segments: [
        { kind: 'line', to: [40, 0, 0], label: 'a' },
        { kind: 'line', to: [40, 20, 0], label: 'b' },
      ],
      depth: [0, 0, 10],
    } as never, []);
    expect(s.faces.length).toBe(2);
    expect(s.faces.map((f) => f.origin).sort()).toEqual(['lat:a', 'lat:b']);
    expect(k.properties(s.shape).area).toBeCloseTo(600, 6);
    expect(s.volume).toBe(0);
    expect(s.solids).toBe(0);
    expect(s.bounds).toEqual({ min: [0, 0, 0], max: [40, 20, 10] });
    expect(k.properties(s.shape).valid).toBe(true);
  });

  it('an arc in the chain: the sheet area is (40 + 10 pi) x 10 mm^2 (a semicircle of radius 10)', async () => {
    const k = await KernelSession.create();
    const s = await k.run({
      op: 'chainSheet',
      start: [0, 0, 0],
      segments: [
        { kind: 'line', to: [40, 0, 0], label: 'a' },
        { kind: 'arc', via: [50, 10, 0], to: [40, 20, 0], label: 'b' },
      ],
      depth: [0, 0, 10],
    } as never, []);
    close(k.properties(s.shape).area, (40 + 10 * Math.PI) * 10, 1e-6);
    expect(s.faces.map((f) => f.origin).sort()).toEqual(['lat:a', 'lat:b']);
  });

  it('a closed square chain makes a tube of four faces with no caps: area 1200 mm^2 (perimeter 120 mm by 10 mm)', async () => {
    const k = await KernelSession.create();
    const s = await k.run({
      op: 'chainSheet',
      closed: true,
      start: [0, 0, 0],
      segments: [
        { kind: 'line', to: [40, 0, 0], label: 'a' },
        { kind: 'line', to: [40, 20, 0], label: 'b' },
        { kind: 'line', to: [0, 20, 0], label: 'c' },
        { kind: 'line', to: [0, 0, 0], label: 'd' },
      ],
      depth: [0, 0, 10],
    } as never, []);
    expect(s.faces.length).toBe(4);
    close(k.properties(s.shape).area, 1200, 1e-6);
    expect(s.solids).toBe(0);
  });

  it('a zero depth and a zero-length segment are refused as degenerate input', async () => {
    const k = await KernelSession.create();
    const segs = [{ kind: 'line' as const, to: [40, 0, 0] as Vec3, label: 'a' }];
    await expect(k.run({ op: 'chainSheet', start: [0, 0, 0], segments: segs, depth: [0, 0, 0] } as never, [])).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      k.run({ op: 'chainSheet', start: [0, 0, 0], segments: [{ kind: 'line', to: [0, 0, 0], label: 'a' }, { kind: 'line', to: [40, 0, 0], label: 'b' }], depth: [0, 0, 10] } as never, []),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('an open chain that returns to its start, or a closed one that does not, is refused', async () => {
    const k = await KernelSession.create();
    const loop = [
      { kind: 'line' as const, to: [40, 0, 0] as Vec3, label: 'a' },
      { kind: 'line' as const, to: [40, 20, 0] as Vec3, label: 'b' },
      { kind: 'line' as const, to: [0, 0, 0] as Vec3, label: 'c' },
    ];
    await expect(k.run({ op: 'chainSheet', start: [0, 0, 0], segments: loop, depth: [0, 0, 10] } as never, [])).rejects.toMatchObject({ reason: 'SELF_INTERSECTING_PATH' });
    const open = [{ kind: 'line' as const, to: [40, 0, 0] as Vec3, label: 'a' }];
    await expect(k.run({ op: 'chainSheet', closed: true, start: [0, 0, 0], segments: open, depth: [0, 0, 10] } as never, [])).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('repeating the sheet ten times leaves the session with the same tokens and library handles', async () => {
    const k = await KernelSession.create();
    const before = k.stats();
    for (let i = 0; i < 10; i++) {
      const s = await k.run({
        op: 'chainSheet',
        start: [0, 0, 0],
        segments: [
          { kind: 'line', to: [40, 0, 0], label: 'a' },
          { kind: 'line', to: [40, 20, 0], label: 'b' },
        ],
        depth: [0, 0, 10],
      } as never, []);
      await k.release(s.shape);
    }
    expect(k.stats()).toEqual({ tokens: before.tokens, liveHandles: before.liveHandles });
  });
});
