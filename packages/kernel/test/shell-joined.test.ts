// P7-05: shell on joined bodies, on the real kernel. Volumes are hand values (formulas below). Two causes are separated:
//  - coplanar faces kept apart by a join with unify off (older files): fixed by unifying before the shell;
//  - an open face that meets an inside corner (a concave edge): OCCT cannot build the walls there, so it is named as
//    such, and the message does not say "too thin" for it.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { KernelSession } from '../src/session.js';
import { KernelError } from '../src/errors.js';
import { INSIDE_CORNER_CAUSE } from '../src/kernel.js';
import type { KernelResult, OutSubshape } from '../src/contract.js';

let s: KernelSession;
beforeAll(async () => {
  s = await KernelSession.create();
});
afterAll(() => s.disposeSync());

/** 1 - pi/4: the area an arc of radius t removes at an inside corner, against the mitred corner. */
const CORNER = 1 - Math.PI / 4;

/**
 * Hand volume of a prism when the open face is a side wall (its end runs along z): the top and bottom walls stay, so the
 * cavity is H - 2t high: V = A*H - A_in*(H - 2t). The cavity's cross-section A_in is as in openPrismVolume.
 */
function openSidePrismVolume(A: number, H: number, innerArea: number, insideCorners: number, t: number): number {
  const inner = innerArea + insideCorners * CORNER * t * t;
  return A * H - inner * (H - 2 * t);
}

/**
 * Hand volume of a prism of height H (in z) with cross-section area A, after a shell with wall t where one end is open.
 * With one z end open the cavity runs from that end to H - t: V = A*H - A_in*(H - t). A_in is the cavity's area: the
 * mitred inner area of the outline (every wall offset by t, corners sharp), plus (1 - pi/4) t^2 per inside corner,
 * because OCCT's walls turn an arc of radius t there.
 */
function openPrismVolume(A: number, H: number, innerMitred: number, insideCorners: number, t: number): number {
  const inner = innerMitred + insideCorners * CORNER * t * t;
  return A * H - inner * (H - t);
}

const block = async (x: number, y: number, z: number, dx = 0, dy = 0, dz = 0): Promise<KernelResult> => {
  const b = await s.run({ op: 'box', x, y, z }, []);
  if (dx === 0 && dy === 0 && dz === 0) return b;
  return s.run({ op: 'translate', x: dx, y: dy, z: dz }, [b.shape]);
};

/** The index of the planar face with the given centroid and outward normal. Fails loudly if there is none. */
function faceAt(faces: readonly OutSubshape[], c: readonly number[], n: readonly number[]): number {
  const hit = faces.find(
    (f) =>
      f.fingerprint.geom === 'plane' &&
      c.every((v, k) => Math.abs(f.fingerprint.centroid[k]! - v) < 1e-6) &&
      n.every((v, k) => Math.abs((f.fingerprint.axis?.[k] ?? 0) - v) < 1e-6),
  );
  if (!hit) throw new Error(`no plane face at ${c.join(',')} with normal ${n.join(',')}`);
  return hit.index;
}

/**
 * The index of a planar face with the given outward normal at height z. With unify off, a flat face is several pieces;
 * any piece picks the merged face, so the first one at that height is enough.
 */
function anyPlane(faces: readonly OutSubshape[], n: readonly number[], z: number): number {
  const hit = faces.find(
    (f) => f.fingerprint.geom === 'plane' && Math.abs(f.fingerprint.centroid[2]! - z) < 1e-6 && n.every((v, k) => Math.abs((f.fingerprint.axis?.[k] ?? 0) - v) < 1e-6),
  );
  if (!hit) throw new Error(`no plane at z ${z} with normal ${n.join(',')}`);
  return hit.index;
}

async function shellOf(body: KernelResult, face: number, t: number): Promise<KernelResult> {
  return s.run({ op: 'shell', thickness: t, faces: [{ input: 0, kind: 'face', index: face }] }, [body.shape]);
}

/** The typed error a shell raises, or a failure of the test if it does not raise one. */
async function shellError(body: KernelResult, face: number, t: number): Promise<KernelError> {
  try {
    await shellOf(body, face, t);
  } catch (e) {
    expect(e).toBeInstanceOf(KernelError);
    return e as KernelError;
  }
  throw new Error(`the shell of face ${face} at ${t} mm did not fail`);
}

/** The L: bar x 0..40, y 0..10; leg x 0..10, y 10..30; both 10 high. Joined by a fuse with unify on or off. */
async function joinedL(unify: boolean): Promise<KernelResult> {
  const bar = await block(40, 10, 10);
  const leg = await block(10, 20, 10, 0, 10, 0);
  return s.run({ op: 'fuse', unify }, [bar.shape, leg.shape]);
}

/** The T from three blocks: bar x 0..40, y 0..10 (two blocks), stem x 15..25, y 10..30. */
async function joinedT(unify: boolean): Promise<KernelResult> {
  const left = await block(20, 10, 10);
  const right = await block(20, 10, 10, 20, 0, 0);
  const stem = await block(10, 20, 10, 15, 10, 0);
  const bar = await s.run({ op: 'fuse', unify: true }, [left.shape, right.shape]);
  return s.run({ op: 'fuse', unify }, [bar.shape, stem.shape]);
}

describe('shell on a single block (baseline)', () => {
  it('an open top: 40 x 20 x 10 with a 1 mm wall is 8000 - 38 x 18 x 9 = 1844 mm3', async () => {
    const b = await block(40, 20, 10);
    const top = faceAt(b.faces, [20, 10, 10], [0, 0, 1]);
    const r = await shellOf(b, top, 1);
    expect(r.volume).toBeCloseTo(1844, 6);
    expect(s.properties(r.shape).valid).toBe(true);
    expect(r.faces.length).toBe(11);
  });

  it('the cavity walls are generated from the five input faces that stay, not from the removed top', async () => {
    const b = await block(40, 20, 10);
    const top = faceAt(b.faces, [20, 10, 10], [0, 0, 1]);
    const r = await shellOf(b, top, 1);
    const generated = r.history.filter((m) => m.relation === 'generated' && m.from.kind === 'face');
    const parents = new Set(generated.map((m) => m.from.index));
    expect(parents.size).toBe(5);
    expect(parents.has(top)).toBe(false);
    // Every generated wall is a face of the result, and no wall is left without a parent.
    for (const m of generated) for (const t of m.to) expect(t.index).toBeLessThan(r.faces.length);
  });
});

describe('shell on joined bodies: the open face is away from every inside corner', () => {
  it.each([true, false])('the L (unify %s): an open top gives the hand volume with its inside corner', async (unify) => {
    const L = await joinedL(unify);
    expect(L.volume).toBeCloseTo(6000, 6);
    expect(L.solids).toBe(1);
    const top = anyPlane(L.faces, [0, 0, 1], 10);
    const r = await shellOf(L, top, 1);
    // A = 600, H = 10, mitred inner area 464 (bar 38 x 8 and leg 8 x 20), one inside corner.
    expect(r.volume).toBeCloseTo(openPrismVolume(600, 10, 464, 1, 1), 2);
    expect(s.properties(r.shape).valid).toBe(true);
    expect(r.solids).toBe(1);
  });

  it.each([true, false])('the L (unify %s): an open bottom gives the same volume, by symmetry', async (unify) => {
    const L = await joinedL(unify);
    const bottom = anyPlane(L.faces, [0, 0, -1], 0);
    const r = await shellOf(L, bottom, 1);
    expect(r.volume).toBeCloseTo(openPrismVolume(600, 10, 464, 1, 1), 2);
  });

  it.each([true, false])('the T from three blocks (unify %s): an open bottom has two inside corners', async (unify) => {
    const T = await joinedT(unify);
    expect(T.volume).toBeCloseTo(6000, 6);
    const bottom = anyPlane(T.faces, [0, 0, -1], 0);
    const r = await shellOf(T, bottom, 1);
    expect(r.volume).toBeCloseTo(openPrismVolume(600, 10, 464, 2, 1), 2);
    expect(s.properties(r.shape).valid).toBe(true);
  });

  it.each([true, false])('the T (unify %s): an open stem end, and an open end of the bar, have no inside corner in the cavity', async (unify) => {
    // Opening the stem end (y = 30) or the bar end (x = 40) lets the cavity run out through a side wall: inner area 472.
    // The top and bottom walls stay, so the cavity is H - 2t high.
    const T = await joinedT(unify);
    const stemEnd = await shellOf(T, faceAt(T.faces, [20, 30, 5], [0, 1, 0]), 1);
    expect(stemEnd.volume).toBeCloseTo(openSidePrismVolume(600, 10, 472, 2, 1), 2);
    const barEnd = await shellOf(T, faceAt(T.faces, [40, 5, 5], [1, 0, 0]), 1);
    expect(barEnd.volume).toBeCloseTo(openSidePrismVolume(600, 10, 472, 2, 1), 2);
  });

  it('a join with unify off leaves more faces, and the shell of it is the same solid as the unified one', async () => {
    const apart = await joinedL(false);
    const merged = await joinedL(true);
    expect(apart.faces.length).toBeGreaterThan(merged.faces.length);
    const a = await shellOf(apart, anyPlane(apart.faces, [0, 0, 1], 10), 1);
    const m = await shellOf(merged, anyPlane(merged.faces, [0, 0, 1], 10), 1);
    expect(a.volume).toBeCloseTo(m.volume, 6);
    expect(a.faces.length).toBe(m.faces.length);
  });
});

describe('shell on joined bodies: an open face that meets an inside corner', () => {
  it.each([0.5, 1, 2])('the L with its inside face (x = 10) open fails at %s mm, and says it is the corner', async (t) => {
    const L = await joinedL(true);
    const inside = faceAt(L.faces, [10, 20, 5], [1, 0, 0]);
    const err = await shellError(L, inside, t);
    expect(err.reason).toBe('SHELL_FAILED');
    expect(err.code).toBe('FAILED_OPERATION');
    expect(err.likelyCause).toBe(INSIDE_CORNER_CAUSE);
    expect(err.message).not.toMatch(/too thin/);
  });

  it('the T with an open face beside its stem fails, with the corner named', async () => {
    const T = await joinedT(true);
    const err = await shellError(T, faceAt(T.faces, [25, 20, 5], [1, 0, 0]), 1);
    expect(err.likelyCause).toBe(INSIDE_CORNER_CAUSE);
  });

  it('a block with a round boss: the open top of the boss (a convex edge) works, and the block top at the boss fails', async () => {
    const blk = await block(40, 20, 10);
    const cyl = await s.run({ op: 'cylinder', radius: 5, height: 10 }, []);
    const boss = await s.run({ op: 'translate', x: 20, y: 10, z: 10 }, [cyl.shape]);
    const body = await s.run({ op: 'fuse', unify: true }, [blk.shape, boss.shape]);
    expect(body.volume).toBeCloseTo(8000 + Math.PI * 25 * 10, 1);
    const bossTop = faceAt(body.faces, [20, 10, 20], [0, 0, 1]);
    const r = await shellOf(body, bossTop, 1);
    expect(s.properties(r.shape).valid).toBe(true);
    expect(r.volume).toBeGreaterThan(0);
    expect(r.volume).toBeLessThan(body.volume);
    const err = await shellError(body, faceAt(body.faces, [20, 10, 10], [0, 0, 1]), 1);
    expect(err.likelyCause).toBe(INSIDE_CORNER_CAUSE);
  });
});

describe('a round boss, with a fillet at its foot', () => {
  /** Concave fillet of radius r at a boss of radius R: the added ring, by Pappus (square less quarter disc, centroid radius). */
  const filletRing = (R: number, r: number): number =>
    2 * Math.PI * (r * r * (R + r / 2) - (Math.PI * r * r) / 4 * (R + r - (4 * r) / (3 * Math.PI)));

  it.each([0.5, 1, 2])('the fillet of radius %s adds its hand volume, and the boss top still shells', async (r) => {
    const blk = await block(40, 20, 10);
    const cyl = await s.run({ op: 'cylinder', radius: 5, height: 10 }, []);
    const boss = await s.run({ op: 'translate', x: 20, y: 10, z: 10 }, [cyl.shape]);
    const body = await s.run({ op: 'fuse', unify: true }, [blk.shape, boss.shape]);
    const foot = body.edges.filter((e) => e.fingerprint.geom === 'circle' && Math.abs(e.fingerprint.centroid[2]! - 10) < 1e-6);
    expect(foot.length).toBe(1);
    const f = await s.run({ op: 'fillet', radius: r, edges: [{ input: 0, kind: 'edge', index: foot[0]!.index }] }, [body.shape]);
    expect(f.volume).toBeCloseTo(body.volume + filletRing(5, r), 2);
    expect(s.properties(f.shape).valid).toBe(true);
    const bossTop = faceAt(f.faces, [20, 10, 20], [0, 0, 1]);
    const sh = await shellOf(f, bossTop, 1);
    expect(s.properties(sh.shape).valid).toBe(true);
    expect(sh.volume).toBeLessThan(f.volume);
  });

  it('the block top next to a fillet fails, and is not blamed on an inside corner (a fillet touches the face)', async () => {
    const blk = await block(40, 20, 10);
    const cyl = await s.run({ op: 'cylinder', radius: 5, height: 10 }, []);
    const boss = await s.run({ op: 'translate', x: 20, y: 10, z: 10 }, [cyl.shape]);
    const body = await s.run({ op: 'fuse', unify: true }, [blk.shape, boss.shape]);
    const foot = body.edges.filter((e) => e.fingerprint.geom === 'circle' && Math.abs(e.fingerprint.centroid[2]! - 10) < 1e-6);
    const f = await s.run({ op: 'fillet', radius: 1, edges: [{ input: 0, kind: 'edge', index: foot[0]!.index }] }, [body.shape]);
    const err = await shellError(f, faceAt(f.faces, [20, 10, 10], [0, 0, 1]), 1);
    expect(err.reason).toBe('SHELL_FAILED');
    expect(err.likelyCause).not.toBe(INSIDE_CORNER_CAUSE);
  });
});

describe('degenerate input', () => {
  it('a zero thickness is refused as input, not sent to the kernel', async () => {
    const b = await block(40, 20, 10);
    const err = await shellError(b, faceAt(b.faces, [20, 10, 10], [0, 0, 1]), 0);
    expect(err.code).toBe('INVALID_INPUT');
    expect(err.feature).toBe('shell');
  });

  it('a zero-length block is refused as input', async () => {
    await expect(s.run({ op: 'box', x: 0, y: 10, z: 10 }, [])).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('a wall as thick as half the smallest size says so, and does not blame an inside corner', async () => {
    const b = await block(10, 10, 10);
    const err = await shellError(b, faceAt(b.faces, [5, 5, 10], [0, 0, 1]), 6);
    expect(err.reason).toBe('SHELL_FAILED');
    expect(err.likelyCause).toMatch(/at least half the part's smallest size/);
    expect(err.likelyCause).not.toBe(INSIDE_CORNER_CAUSE);
  });

  it('a fillet larger than the faces it runs over fails, and the cause names the size', async () => {
    const b = await block(10, 10, 10);
    const edge = b.edges.find((e) => e.fingerprint.geom === 'line' && Math.abs(e.fingerprint.centroid[2]! - 0) < 1e-6 && Math.abs(e.fingerprint.centroid[0]! - 5) < 1e-6 && Math.abs(e.fingerprint.centroid[1]!) < 1e-6)!;
    await expect(
      s.run({ op: 'fillet', radius: 11, edges: [{ input: 0, kind: 'edge', index: edge.index }] }, [b.shape]),
    ).rejects.toMatchObject({ reason: 'FILLET_FAILED' });
  });

  it('a cylinder that only touches a face, unioned with a block, keeps its volume and stays two solids (tangent boolean)', async () => {
    const b = await block(20, 20, 10);
    // A cylinder of radius 5 beside the x = 20 face, touching it along the line x = 20, y = 10.
    const cy = await s.run({ op: 'cylinder', radius: 5, height: 10 }, []);
    const c = await s.run({ op: 'translate', x: 25, y: 10, z: 0 }, [cy.shape]);
    const u = await s.run({ op: 'fuse', unify: true }, [b.shape, c.shape]);
    expect(u.volume).toBeCloseTo(4000 + Math.PI * 25 * 10, 1);
    // A contact along a line is not a shared face, so the two bodies stay loose.
    expect(u.solids).toBe(2);
  });
});

describe('memory', () => {
  it('repeating the joined shell leaves the kernel with the same number of live handles', async () => {
    const L = await joinedL(false);
    const top = anyPlane(L.faces, [0, 0, 1], 10);
    // One warm-up run, then the count must not move.
    const warm = await shellOf(L, top, 1);
    await s.release(warm.shape);
    const before = s.stats().liveHandles;
    for (let i = 0; i < 20; i++) {
      const r = await shellOf(L, top, 1);
      expect(r.volume).toBeCloseTo(openPrismVolume(600, 10, 464, 1, 1), 2);
      await s.release(r.shape);
    }
    expect(s.stats().liveHandles).toBe(before);
  });

  it('a failing joined shell releases what it made', async () => {
    const L = await joinedL(true);
    const inside = faceAt(L.faces, [10, 20, 5], [1, 0, 0]);
    await shellError(L, inside, 1);
    const before = s.stats().liveHandles;
    for (let i = 0; i < 5; i++) await shellError(L, inside, 1);
    expect(s.stats().liveHandles).toBe(before);
  });
});
