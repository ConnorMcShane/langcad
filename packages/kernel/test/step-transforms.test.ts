/**
 * The three body-moving steps of P8-01 (move, rotate, scale) as the kernel sees them: each is the kernel's transform
 * operation with the matrix the document layer builds. Every expected value is worked out by hand in the test. The body is
 * a 10 x 20 x 30 mm block at [0,10] x [0,20] x [0,30], volume 6000 mm^3, with 6 faces and 12 edges.
 *
 * Scale: a uniform factor k multiplies every length by k, so the volume is multiplied by k^3. A factor of 2 gives eight
 * times the volume, not twice (2 x 2 x 2 = 8).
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

const BLOCK_VOLUME = 6000;

async function block(): Promise<ShapeToken> {
  const f = (await s.run({ op: 'profileFace', profile: rectProfile(0, 0, 10, 20) }, [])).shape;
  const body = (await s.run({ op: 'extrude', mode: { kind: 'oneSide', distance: 30 } }, [f])).shape;
  await s.release(f);
  return body;
}

/** The 3x4 row-major matrix the document layer sends for a move: the identity linear part and the offset. */
function moveMatrix(dx: number, dy: number, dz: number): number[] {
  return [1, 0, 0, dx, 0, 1, 0, dy, 0, 0, 1, dz];
}

/** A turn of `angle` radians about the Z axis through the origin (right-hand rule). */
function turnZMatrix(angle: number): number[] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0];
}

/** A uniform scale by `k` about the origin. */
function scaleMatrix(k: number): number[] {
  return [k, 0, 0, 0, 0, k, 0, 0, 0, 0, k, 0];
}

describe('move: a translation of the block', () => {
  it('a move by 10 mm along X keeps the volume and moves the box to x in [10, 20]', async () => {
    const b = await block();
    const r = await s.run({ op: 'transform', matrix: moveMatrix(10, 0, 0) }, [b]);
    const p = s.properties(r.shape);
    close(p.volume, BLOCK_VOLUME, 1e-9);
    close(p.bbox.min[0], 10, 1e-6);
    close(p.bbox.max[0], 20, 1e-6);
    close(p.bbox.min[1], 0, 1e-6);
    close(p.bbox.max[2], 30, 1e-6);
    expect(p.faces).toBe(6);
    expect(p.edges).toBe(12);
    expect(p.valid).toBe(true);
    await s.release(r.shape);
    await s.release(b);
  });

  it('a move with negative and zero components lands the box at [-3, 7] x [0, 20] x [4, 34]', async () => {
    const b = await block();
    const r = await s.run({ op: 'transform', matrix: moveMatrix(-3, 0, 4) }, [b]);
    const p = s.properties(r.shape);
    close(p.volume, BLOCK_VOLUME, 1e-9);
    close(p.bbox.min[0], -3, 1e-6);
    close(p.bbox.max[0], 7, 1e-6);
    close(p.bbox.min[2], 4, 1e-6);
    close(p.bbox.max[2], 34, 1e-6);
    expect(p.valid).toBe(true);
    await s.release(r.shape);
    await s.release(b);
  });

  it('a zero-length move is the identity: the box does not change', async () => {
    const b = await block();
    const r = await s.run({ op: 'transform', matrix: moveMatrix(0, 0, 0) }, [b]);
    const p = s.properties(r.shape);
    close(p.volume, BLOCK_VOLUME, 1e-9);
    close(p.bbox.min[0], 0, 1e-6);
    close(p.bbox.max[0], 10, 1e-6);
    close(p.bbox.max[1], 20, 1e-6);
    close(p.bbox.max[2], 30, 1e-6);
    expect(p.faces).toBe(6);
    await s.release(r.shape);
    await s.release(b);
  });
});

describe('rotate: a turn of the block about Z', () => {
  it('a 90 degree turn about Z maps [0,10] x [0,20] to [-20,0] x [0,10]', async () => {
    const b = await block();
    const r = await s.run({ op: 'transform', matrix: turnZMatrix(Math.PI / 2) }, [b]);
    const p = s.properties(r.shape);
    close(p.volume, BLOCK_VOLUME, 1e-9);
    close(p.bbox.min[0], -20, 1e-6);
    close(p.bbox.max[0], 0, 1e-6);
    close(p.bbox.min[1], 0, 1e-6);
    close(p.bbox.max[1], 10, 1e-6);
    close(p.bbox.max[2], 30, 1e-6);
    expect(p.faces).toBe(6);
    expect(p.edges).toBe(12);
    expect(p.valid).toBe(true);
    await s.release(r.shape);
    await s.release(b);
  });

  it('a -90 degree turn about Z maps [0,10] x [0,20] to [0,20] x [-10,0]', async () => {
    const b = await block();
    const r = await s.run({ op: 'transform', matrix: turnZMatrix(-Math.PI / 2) }, [b]);
    const p = s.properties(r.shape);
    close(p.volume, BLOCK_VOLUME, 1e-9);
    close(p.bbox.min[0], 0, 1e-6);
    close(p.bbox.max[0], 20, 1e-6);
    close(p.bbox.min[1], -10, 1e-6);
    close(p.bbox.max[1], 0, 1e-6);
    expect(p.valid).toBe(true);
    await s.release(r.shape);
    await s.release(b);
  });

  it('a zero-angle turn is the identity', async () => {
    const b = await block();
    const r = await s.run({ op: 'transform', matrix: turnZMatrix(0) }, [b]);
    const p = s.properties(r.shape);
    close(p.volume, BLOCK_VOLUME, 1e-9);
    close(p.bbox.max[0], 10, 1e-6);
    close(p.bbox.max[1], 20, 1e-6);
    await s.release(r.shape);
    await s.release(b);
  });
});

describe('scale: a uniform factor about the origin', () => {
  it('a factor of 2 makes the box [0,20] x [0,40] x [0,60] and multiplies the volume by eight', async () => {
    const b = await block();
    const r = await s.run({ op: 'transform', matrix: scaleMatrix(2) }, [b]);
    const p = s.properties(r.shape);
    close(p.volume, 8 * BLOCK_VOLUME, 1e-9);
    close(p.bbox.max[0], 20, 1e-6);
    close(p.bbox.max[1], 40, 1e-6);
    close(p.bbox.max[2], 60, 1e-6);
    close(p.bbox.min[0], 0, 1e-6);
    expect(p.faces).toBe(6);
    expect(p.edges).toBe(12);
    expect(p.valid).toBe(true);
    await s.release(r.shape);
    await s.release(b);
  });

  it('a factor of 0.5 about the origin takes a moved box to half its distance from the origin', async () => {
    const b = await block();
    const moved = await s.run({ op: 'transform', matrix: moveMatrix(10, 0, 0) }, [b]);
    const r = await s.run({ op: 'transform', matrix: scaleMatrix(0.5) }, [moved.shape]);
    const p = s.properties(r.shape);
    close(p.volume, BLOCK_VOLUME / 8, 1e-9);
    close(p.bbox.min[0], 5, 1e-6);
    close(p.bbox.max[0], 10, 1e-6);
    close(p.bbox.max[2], 15, 1e-6);
    expect(p.valid).toBe(true);
    await s.release(r.shape);
    await s.release(moved.shape);
    await s.release(b);
  });

  it('a factor that flattens the body (zero) is refused as degenerate, and the input is still valid', async () => {
    const b = await block();
    await expect(s.run({ op: 'transform', matrix: scaleMatrix(0) }, [b])).rejects.toBeInstanceOf(KernelError);
    const p = s.properties(b);
    close(p.volume, BLOCK_VOLUME, 1e-9);
    await s.release(b);
  });
});

describe('scale: small uniform factors shrink the body and are not refused as flat', () => {
  it('a factor of 1e-3 gives the block volume 6000 x 1e-9 mm^3, valid', async () => {
    const b = await block();
    const r = await s.run({ op: 'transform', matrix: scaleMatrix(1e-3) }, [b]);
    const p = s.properties(r.shape);
    close(p.volume, BLOCK_VOLUME * 1e-9, 1e-6, 1e-18);
    close(p.bbox.max[0], 0.01, 1e-6);
    expect(p.valid).toBe(true);
    await s.release(r.shape);
    await s.release(b);
  });

  it('a factor of 1e-5 (below the old absolute test of 1e-4) is still a valid, shrunken solid', async () => {
    const b = await block();
    const r = await s.run({ op: 'transform', matrix: scaleMatrix(1e-5) }, [b]);
    const p = s.properties(r.shape);
    close(p.bbox.max[0], 1e-4, 1e-6);
    close(p.bbox.max[2], 3e-4, 1e-6);
    expect(p.faces).toBe(6);
    await s.release(r.shape);
    await s.release(b);
  });

  it('a linear part whose first two columns are nearly parallel (det 1e-14 against unit columns) is refused as degenerate', async () => {
    const b = await block();
    // Columns (1, 0, 0) and (1, 1e-14, 0): their determinant is 1e-14, the product of the column lengths is 1.
    await expect(s.run({ op: 'transform', matrix: [1, 1, 0, 0, 0, 1e-14, 0, 0, 0, 0, 1, 0] }, [b])).rejects.toBeInstanceOf(KernelError);
    await s.release(b);
  });
});

describe('copy: the input token keeps its geometry after each step', () => {
  it('a moved, turned or scaled copy leaves the original block where it was', async () => {
    const b = await block();
    const before = s.properties(b);
    const moved = await s.run({ op: 'transform', matrix: moveMatrix(10, 0, 0) }, [b]);
    const turned = await s.run({ op: 'transform', matrix: turnZMatrix(Math.PI / 2) }, [b]);
    const scaled = await s.run({ op: 'transform', matrix: scaleMatrix(2) }, [b]);
    const after = s.properties(b);
    close(after.volume, before.volume, 1e-9);
    close(after.bbox.min[0], 0, 1e-6);
    close(after.bbox.max[0], 10, 1e-6);
    close(after.bbox.max[1], 20, 1e-6);
    close(after.bbox.max[2], 30, 1e-6);
    expect(after.faces).toBe(6);
    // The three copies are the geometry each step asked for.
    close(s.properties(moved.shape).bbox.min[0], 10, 1e-6);
    close(s.properties(turned.shape).bbox.min[0], -20, 1e-6);
    close(s.properties(scaled.shape).volume, 8 * BLOCK_VOLUME, 1e-9);
    for (const t of [moved.shape, turned.shape, scaled.shape, b]) await s.release(t);
  });
});

describe('repeating each step leaves the live handles where they started', () => {
  it('25 moves, turns and scales of one block release every handle they make', async () => {
    const b = await block();
    const before = s.stats().liveHandles;
    for (let i = 0; i < 25; i++) {
      const m = await s.run({ op: 'transform', matrix: moveMatrix(10, 0, 0) }, [b]);
      await s.release(m.shape);
      const t = await s.run({ op: 'transform', matrix: turnZMatrix(Math.PI / 2) }, [b]);
      await s.release(t.shape);
      const k = await s.run({ op: 'transform', matrix: scaleMatrix(2) }, [b]);
      await s.release(k.shape);
    }
    expect(s.stats().liveHandles).toBe(before);
    close(s.properties(b).volume, BLOCK_VOLUME, 1e-9);
    await s.release(b);
  });
});
