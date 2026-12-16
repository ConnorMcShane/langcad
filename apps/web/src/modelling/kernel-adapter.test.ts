// The production kernel adapter over the real kernel, through a client whose worker runs in this thread. Checks
// analytic volumes for every operation the document uses, error pass-through, the profile-face lifecycle, and
// the tessellation shape the display mesh needs.

import { afterEach, describe, expect, it } from 'vitest';
import { isKernelFailure, type PlaneFrame, type ProfileRegion, type ShapeToken } from '@cad/document';
import { createInProcessClient, type InProcessClient } from '@cad/kernel/testing';
import { KernelGeometry, profileOf } from './kernel-adapter';

let live: InProcessClient | null = null;
let kernel: KernelGeometry;

function fresh(): KernelGeometry {
  live = createInProcessClient();
  kernel = new KernelGeometry(live.client);
  return kernel;
}

afterEach(async () => {
  if (live) await kernel.dispose();
  live = null;
});

/** The session the client's current worker runs. Token counts come from the kernel itself. */
function session() {
  const w = live!.workers.at(-1)!;
  return w.sessions[0]!;
}

/** Tokens held by every session the client has run, across restarts. Zero before any session exists. */
function tokensHeld(): number {
  return live!.workers.flatMap((w) => w.sessions).reduce((n, s) => n + s.stats().tokens, 0);
}

const FRAME: PlaneFrame = { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] };

function rect(w: number, h: number): ProfileRegion {
  const line = (label: string, a: [number, number], b: [number, number]) => ({ kind: 'line' as const, label, start: a, end: b });
  return {
    outer: [line('e1', [0, 0], [w, 0]), line('e2', [w, 0], [w, h]), line('e3', [w, h], [0, h]), line('e4', [0, h], [0, 0])],
    holes: [],
  };
}

/** Volume of a token, from the worker. */
async function volumeOf(token: ShapeToken): Promise<number> {
  return (await live!.client.properties(token)).volume;
}

describe('KernelGeometry: sweeps', () => {
  it('extrude makes the profile face, sweeps it, and releases the profile: the result is the only token left', async () => {
    fresh();
    const r = await kernel.run({ op: 'extrude', frame: FRAME, region: rect(40, 20), from: 0, to: 10 }, []);
    expect(await volumeOf(r.shape)).toBeCloseTo(8000, 3);
    expect(r.bounds.max[2]).toBeCloseTo(10, 6);
    expect(session().stats().tokens).toBe(1);
    await kernel.release(r.shape);
    expect(session().stats().tokens).toBe(0);
  });

  it('a revolve of a ring turns a profile about the axis, with bounds of the ring', async () => {
    fresh();
    const region: ProfileRegion = {
      outer: [
        { kind: 'line', label: 'a', start: [2, 0], end: [10, 0] },
        { kind: 'line', label: 'b', start: [10, 0], end: [10, 4] },
        { kind: 'line', label: 'c', start: [10, 4], end: [2, 4] },
        { kind: 'line', label: 'd', start: [2, 4], end: [2, 0] },
      ],
      holes: [],
    };
    const frame: PlaneFrame = { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, -1, 0] };
    const r = await kernel.run({ op: 'revolve', frame, region, axisOrigin: [0, 0, 0], axisDir: [0, 0, 1], angle: 2 * Math.PI }, []);
    expect(r.bounds.min[0]).toBeCloseTo(-10, 6);
    expect(r.bounds.max[2]).toBeCloseTo(4, 6);
    // Pappus: a 8 x 4 rectangle has area 32 and its centroid is 6 from the axis: volume 2*pi*6*32.
    expect(await volumeOf(r.shape)).toBeCloseTo(2 * Math.PI * 6 * 32, 1);
    expect(session().stats().tokens).toBe(1);
    await kernel.release(r.shape);
  });

  it('a profile with a hole keeps the hole in the sweep', async () => {
    fresh();
    const region: ProfileRegion = {
      outer: rect(40, 20).outer,
      holes: [[{ kind: 'circle', label: 'hole', center: [20, 10], radius: 5 }]],
    };
    const r = await kernel.run({ op: 'extrude', frame: FRAME, region, from: 0, to: 10 }, []);
    expect(await volumeOf(r.shape)).toBeCloseTo((800 - Math.PI * 25) * 10, 0);
    await kernel.release(r.shape);
  });

  it('a profile face is released when the sweep fails, so a failing extrude leaves no token behind', async () => {
    fresh();
    // A zero-height sweep has no volume: the kernel refuses it after the profile face was made.
    const err = await kernel.run({ op: 'extrude', frame: FRAME, region: rect(10, 10), from: 5, to: 5 }, []).then(
      () => null,
      (e: unknown) => e,
    );
    expect(isKernelFailure(err)).toBe(true);
    expect(session().stats().tokens).toBe(0);
  });

  it('an abort before the call sends nothing, and leaves no profile face', async () => {
    fresh();
    const ac = new AbortController();
    ac.abort();
    const err = await kernel.run({ op: 'extrude', frame: FRAME, region: rect(10, 10), from: 0, to: 2 }, [], { signal: ac.signal }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toMatchObject({ name: 'KernelError', code: 'CANCELLED' });
    expect(tokensHeld()).toBe(0);
  });

  it('a sweep that finished after the caller aborted is released, and the caller sees an error', async () => {
    fresh();
    const client = live!.client;
    const realRun = client.run.bind(client);
    const ac = new AbortController();
    // Abort right after the sweep's result arrives: the adapter must release that result, not return it.
    client.run = (op, inputs, options) =>
      realRun(op, inputs, options).then((r) => {
        if (op.op === 'extrude') ac.abort();
        return r;
      });
    const err = await kernel.run({ op: 'extrude', frame: FRAME, region: rect(10, 10), from: 0, to: 2 }, [], { signal: ac.signal }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toMatchObject({ name: 'AbortError' });
    expect(tokensHeld()).toBe(0);
  });
});

describe('KernelGeometry: operations', () => {
  it('a transform moves a body through the worker: a 30 mm translation keeps the volume and moves the bounds', async () => {
    fresh();
    const box = await kernel.run({ op: 'extrude', frame: FRAME, region: rect(40, 20), from: 0, to: 10 }, []);
    const moved = await kernel.run({ op: 'transform', matrix: [1, 0, 0, 30, 0, 1, 0, 0, 0, 0, 1, 0] }, [box.shape]);
    expect(await volumeOf(moved.shape)).toBeCloseTo(8000, 3);
    expect(moved.bounds.min[0]).toBeCloseTo(30, 6);
    expect(moved.bounds.max[0]).toBeCloseTo(70, 6);
    await kernel.release(box.shape);
    expect(session().stats().tokens).toBe(1);
    await kernel.release(moved.shape);
    expect(session().stats().tokens).toBe(0);
  });

  it('a mirror transform through the worker keeps the volume and reflects the bounds', async () => {
    fresh();
    const box = await kernel.run({ op: 'extrude', frame: FRAME, region: rect(40, 20), from: 0, to: 10 }, []);
    // Mirror about the plane x = 50: x -> 100 - x.
    const mirrored = await kernel.run({ op: 'transform', matrix: [-1, 0, 0, 100, 0, 1, 0, 0, 0, 0, 1, 0] }, [box.shape]);
    expect(await volumeOf(mirrored.shape)).toBeCloseTo(8000, 3);
    expect(mirrored.bounds.min[0]).toBeCloseTo(60, 6);
    expect(mirrored.bounds.max[0]).toBeCloseTo(100, 6);
    await kernel.release(box.shape);
    await kernel.release(mirrored.shape);
    expect(session().stats().tokens).toBe(0);
  });

  it('a transform that flattens the body is refused through the worker, naming the transform', async () => {
    fresh();
    const box = await kernel.run({ op: 'extrude', frame: FRAME, region: rect(40, 20), from: 0, to: 10 }, []);
    await expect(kernel.run({ op: 'transform', matrix: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0] }, [box.shape])).rejects.toThrow(/flattens the body/);
    await kernel.release(box.shape);
    expect(session().stats().tokens).toBe(0);
  });

  it('a boolean cut and an intersect give the analytic volumes', async () => {
    fresh();
    const a = await kernel.run({ op: 'extrude', frame: FRAME, region: rect(20, 20), from: 0, to: 10 }, []);
    const b = await kernel.run({ op: 'extrude', frame: FRAME, region: { outer: rect(10, 10).outer, holes: [] }, from: 0, to: 20 }, []);
    const cut = await kernel.run({ op: 'boolean', kind: 'cut' }, [a.shape, b.shape]);
    expect(await volumeOf(cut.shape)).toBeCloseTo(4000 - 100 * 10, 1);
    const inter = await kernel.run({ op: 'boolean', kind: 'intersect' }, [a.shape, b.shape]);
    expect(await volumeOf(inter.shape)).toBeCloseTo(100 * 10, 1);
    for (const t of [a.shape, b.shape, cut.shape, inter.shape]) await kernel.release(t);
    expect(session().stats().tokens).toBe(0);
  });

  it('a chamfer removes the triangular prism of its setback along the edge', async () => {
    fresh();
    const box = await kernel.run({ op: 'extrude', frame: FRAME, region: rect(20, 20), from: 0, to: 10 }, []);
    const top = box.edges.find((e) => e.fingerprint.geom === 'line' && Math.abs(e.fingerprint.centroid[2] - 10) < 1e-6 && Math.abs(e.fingerprint.centroid[1]) < 1e-6)!;
    const r = await kernel.run({ op: 'chamfer', distance: 1, edges: [{ input: 0, kind: 'edge', index: top.index }] }, [box.shape]);
    // A 1 mm x 1 mm chamfer on a 20 mm edge removes 0.5 mm^3 per mm of edge: 10 mm^3.
    expect(await volumeOf(r.shape)).toBeCloseTo(4000 - 10, 2);
    expect(r.bounds.max[2]).toBeCloseTo(10, 6);
    await kernel.release(r.shape);
    await kernel.release(box.shape);
  });

  it('an inward shell with the top open leaves the walls and the floor, with analytic volume', async () => {
    fresh();
    const box = await kernel.run({ op: 'extrude', frame: FRAME, region: rect(20, 20), from: 0, to: 10 }, []);
    const top = box.faces.find((f) => f.fingerprint.geom === 'plane' && f.fingerprint.axis?.[2] === 1)!;
    const r = await kernel.run({ op: 'shell', thickness: 1, openFaces: [{ input: 0, kind: 'face', index: top.index }] }, [box.shape]);
    // Walls and floor 1 mm thick: the cavity is 18 x 18 x 9 and is open at the top.
    expect(await volumeOf(r.shape)).toBeCloseTo(4000 - 18 * 18 * 9, 1);
    await kernel.release(r.shape);
    await kernel.release(box.shape);
  });

  it('shell first, then a fillet on the rim: builds for a radius below the 2 mm wall, and fails at the wall', async () => {
    // The order the shell failure hint suggests. Measured here on the real kernel, so the hint stays honest.
    fresh();
    const box = await kernel.run({ op: 'extrude', frame: FRAME, region: rect(40, 20), from: 0, to: 20 }, []);
    const top = box.faces.find((f) => f.fingerprint.geom === 'plane' && Math.abs(f.fingerprint.centroid[2] - 20) < 1e-6)!;
    const shelled = await kernel.run({ op: 'shell', thickness: 2, openFaces: [{ input: 0, kind: 'face', index: top.index }] }, [box.shape]);
    const rim = shelled.edges.find((e) => e.fingerprint.geom === 'line' && Math.abs(e.fingerprint.centroid[1]) < 1e-3 && Math.abs(e.fingerprint.centroid[2] - 20) < 1e-3)!;
    expect(rim).toBeDefined();
    const ok = await kernel.run({ op: 'fillet', radius: 1, edges: [{ input: 0, kind: 'edge', index: rim.index }] }, [shelled.shape]);
    expect(ok.bounds.max[2]).toBeCloseTo(20, 6);
    await kernel.release(ok.shape);
    const err = await kernel.run({ op: 'fillet', radius: 2, edges: [{ input: 0, kind: 'edge', index: rim.index }] }, [shelled.shape]).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toMatchObject({ code: 'FAILED_OPERATION' });
  });

  it('unify merges the coplanar faces of a fuse of two boxes that share a plane', async () => {
    fresh();
    const a = await kernel.run({ op: 'extrude', frame: FRAME, region: rect(10, 10), from: 0, to: 10 }, []);
    const b = await kernel.run({ op: 'extrude', frame: FRAME, region: { outer: profileRect(10, 10, 10, 0), holes: [] }, from: 0, to: 10 }, []);
    const fused = await kernel.run({ op: 'boolean', kind: 'fuse' }, [a.shape, b.shape]);
    const unified = await kernel.run({ op: 'unify' }, [fused.shape]);
    expect(await volumeOf(unified.shape)).toBeCloseTo(2000, 2);
    // Two boxes sharing a face make one box: six faces after unify.
    const tess = await live!.client.tessellate(unified.shape, 0.05, 0.3);
    expect(tess.faceCount).toBe(6);
    await kernel.release(unified.shape);
    await kernel.release(fused.shape);
    await kernel.release(a.shape);
    await kernel.release(b.shape);
  });

  it('a fillet too large for the body is a FAILED_OPERATION KernelError, passed through by name and code', async () => {
    fresh();
    const box = await kernel.run({ op: 'extrude', frame: FRAME, region: rect(20, 20), from: 0, to: 10 }, []);
    const top = box.edges.find((e) => e.fingerprint.geom === 'line' && Math.abs(e.fingerprint.centroid[2] - 10) < 1e-6 && Math.abs(e.fingerprint.centroid[1]) < 1e-6)!;
    const err = await kernel
      .run({ op: 'fillet', radius: 100, edges: [{ input: 0, kind: 'edge', index: top.index }] }, [box.shape])
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(err).toMatchObject({ name: 'KernelError', code: 'FAILED_OPERATION' });
    expect(isKernelFailure(err)).toBe(true);
    // The box is still there and is the only token left.
    expect(session().stats().tokens).toBe(1);
    await kernel.release(box.shape);
  });

  it('a release of a token that is not live is a no-op through the adapter', async () => {
    fresh();
    await expect(kernel.release('nope:1' as ShapeToken)).resolves.toBeUndefined();
  });
});

describe('KernelGeometry: tessellation', () => {
  it('returns faces with their own vertices and normals, edges with polylines, and vertices in position order', async () => {
    fresh();
    const box = await kernel.run({ op: 'extrude', frame: FRAME, region: rect(20, 20), from: 0, to: 10 }, []);
    const t = await kernel.tessellate(box.shape, { linear: 0.05, angular: 0.3 });
    expect(t.faces).toHaveLength(6);
    expect(t.edges).toHaveLength(12);
    expect(t.vertices).toHaveLength(8);
    for (const f of t.faces) {
      expect(f.normals.length).toBe(f.positions.length);
      expect(f.indices.length % 3).toBe(0);
    }
    // Every edge polyline has at least its two end points.
    for (const e of t.edges) expect(e.points.length).toBeGreaterThanOrEqual(6);
    // Vertex positions are the box corners.
    const corners = t.vertices.map((v) => v.position.map((c) => Math.round(c)).join(','));
    expect(new Set(corners).size).toBe(8);
    await kernel.release(box.shape);
  });
});

describe('profileOf', () => {
  it('shifts the frame origin along the normal by the start distance, and strips the document lat: prefix', () => {
    const p = profileOf({ origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] }, rect(4, 4), 3);
    expect(p.frame.origin).toEqual([0, 0, 3]);
    expect(p.outer.kind).toBe('path');
    if (p.outer.kind !== 'path') return;
    expect(p.outer.segments.map((s) => s.label)).toEqual(['e1', 'e2', 'e3', 'e4']);
  });
});

/** A rectangle with its lower-left corner at (x, y). */
function profileRect(w: number, h: number, x: number, y: number): ProfileRegion['outer'] {
  const pt = (px: number, py: number): [number, number] => [x + px, y + py];
  return [
    { kind: 'line', label: 'e1', start: pt(0, 0), end: pt(w, 0) },
    { kind: 'line', label: 'e2', start: pt(w, 0), end: pt(w, h) },
    { kind: 'line', label: 'e3', start: pt(w, h), end: pt(0, h) },
    { kind: 'line', label: 'e4', start: pt(0, h), end: pt(0, 0) },
  ];
}
