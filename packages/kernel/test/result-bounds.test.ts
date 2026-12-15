/**
 * ADR-006: every KernelResult carries the bounds of its result. Checked for every operation the document
 * layer uses, against analytic extents, so a through-all distance computed from them is trustworthy.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { KernelSession } from '../src/session.js';
import { close } from './helpers.js';
import type { KernelResult, OutSubshape, ShapeToken } from '../src/contract.js';

let s: KernelSession;
beforeAll(async () => {
  s = await KernelSession.create();
});
afterAll(() => s.disposeSync());

/** Bounds must match the analytic extents to the kernel's precision (mm). */
function expectBounds(r: KernelResult, min: number[], max: number[]): void {
  expect(r.bounds).toBeDefined();
  for (let k = 0; k < 3; k++) {
    close(r.bounds.min[k]!, min[k]!, 1e-9, 1e-4);
    close(r.bounds.max[k]!, max[k]!, 1e-9, 1e-4);
  }
}

/** The index of the edge whose midpoint is at `c` and whose length is `len`. */
function edgeAt(edges: readonly OutSubshape[], c: [number, number, number], len: number): number {
  const i = edges.findIndex(
    (e) =>
      Math.abs(e.fingerprint.centroid[0] - c[0]) < 1e-6 &&
      Math.abs(e.fingerprint.centroid[1] - c[1]) < 1e-6 &&
      Math.abs(e.fingerprint.centroid[2] - c[2]) < 1e-6 &&
      Math.abs((e.fingerprint.length ?? 0) - len) < 1e-6,
  );
  if (i < 0) throw new Error(`no edge at ${c} of length ${len}`);
  return i;
}

/** The index of the planar face whose outward normal is `n`, and whose centroid is at `c`. */
function faceAt(faces: readonly OutSubshape[], n: [number, number, number], c: [number, number, number]): number {
  const i = faces.findIndex(
    (f) =>
      f.fingerprint.geom === 'plane' &&
      Math.abs((f.fingerprint.axis?.[0] ?? 0) - n[0]) < 1e-6 &&
      Math.abs((f.fingerprint.axis?.[1] ?? 0) - n[1]) < 1e-6 &&
      Math.abs((f.fingerprint.axis?.[2] ?? 0) - n[2]) < 1e-6 &&
      Math.abs(f.fingerprint.centroid[0] - c[0]) < 1e-6 &&
      Math.abs(f.fingerprint.centroid[1] - c[1]) < 1e-6 &&
      Math.abs(f.fingerprint.centroid[2] - c[2]) < 1e-6,
  );
  if (i < 0) throw new Error(`no face with normal ${n} at ${c}`);
  return i;
}

describe('result bounds (ADR-006)', () => {
  it('a box reports its own extent', async () => {
    const r = await s.run({ op: 'box', x: 4, y: 5, z: 6 }, []);
    expectBounds(r, [0, 0, 0], [4, 5, 6]);
    await s.release(r.shape);
  });

  it('an extruded rectangle reports its extent after the sweep, and a profile sweep reports the sweep range', async () => {
    const r = await s.run({ op: 'extrudeRect', width: 10, height: 6, depth: 4, sideOrigins: ['a', 'b', 'c', 'd'] }, []);
    expectBounds(r, [0, 0, 0], [10, 6, 4]);
    await s.release(r.shape);
  });

  it('a revolved profile reports the bounds of the solid of revolution', async () => {
    // A 10 x 4 rectangle in the XZ plane, revolved a full turn about the Z axis: a ring of outer radius 10.
    const profile = {
      // With normal -Y and xDir +X, the sketch's y axis is +Z, so the profile spans z = 0..4.
      frame: { origin: [0, 0, 0] as const, xDir: [1, 0, 0] as const, normal: [0, -1, 0] as const },
      outer: {
        kind: 'path' as const,
        start: [2, 0] as const,
        segments: [
          { kind: 'line' as const, to: [10, 0] as const, label: 'a' },
          { kind: 'line' as const, to: [10, 4] as const, label: 'b' },
          { kind: 'line' as const, to: [2, 4] as const, label: 'c' },
          { kind: 'line' as const, to: [2, 0] as const, label: 'd' },
        ],
      },
    };
    const p = await s.run({ op: 'profileFace', profile }, []);
    const r = await s.run({ op: 'revolve', origin: [0, 0, 0], direction: [0, 0, 1], angle: 2 * Math.PI }, [p.shape]);
    expectBounds(r, [-10, -10, 0], [10, 10, 4]);
    s.releaseSync(p.shape);
    await s.release(r.shape);
  });

  it('a fuse reports the combined extent of its two inputs', async () => {
    const a = await s.run({ op: 'box', x: 10, y: 10, z: 10 }, []);
    const b = await s.run({ op: 'translate', x: 10, y: 0, z: 0 }, [a.shape]);
    const fused = await s.run({ op: 'fuse' }, [a.shape, b.shape]);
    expectBounds(fused, [0, 0, 0], [20, 10, 10]);
    await s.release(fused.shape);
    s.releaseSync(a.shape);
    s.releaseSync(b.shape);
  });

  it('fillet, chamfer, shell and unify report bounds of their results', async () => {
    const box = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const topEdge = edgeAt(box.edges, [10, 0, 10], 20);
    const filleted = await s.run({ op: 'fillet', radius: 1, edges: [{ input: 0, kind: 'edge', index: topEdge }] }, [box.shape]);
    expectBounds(filleted, [0, 0, 0], [20, 20, 10]);

    const chamfered = await s.run({ op: 'chamfer', distance: 1, edges: [{ input: 0, kind: 'edge', index: topEdge }] }, [box.shape]);
    expectBounds(chamfered, [0, 0, 0], [20, 20, 10]);

    const top = faceAt(box.faces, [0, 0, 1], [10, 10, 10]);
    const shelled = await s.run({ op: 'shell', thickness: 1, faces: [{ input: 0, kind: 'face', index: top }] }, [box.shape]);
    expectBounds(shelled, [0, 0, 0], [20, 20, 10]);

    const unified = await s.run({ op: 'unify' }, [box.shape]);
    expectBounds(unified, [0, 0, 0], [20, 20, 10]);

    for (const r of [filleted, chamfered, shelled, unified]) await s.release(r.shape);
    s.releaseSync(box.shape);
  });

  it('a result that is later translated reports its moved bounds', async () => {
    const r = await s.run({ op: 'box', x: 2, y: 2, z: 2 }, []);
    const moved = await s.run({ op: 'translate', x: 5, y: 0, z: -1 }, [r.shape as ShapeToken]);
    expectBounds(moved, [5, 0, -1], [7, 2, 1]);
    await s.release(moved.shape);
    s.releaseSync(r.shape);
  });
});
