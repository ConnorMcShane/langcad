/**
 * Sweeps along the edges of a body (P7-06) on the real kernel. The chosen edges become one ordered wire, open or closed, and a
 * sweep starts where its profile sits. Volumes are hand values: a circle of radius r swept along a centre line of length L
 * with mitred corners has volume pi r^2 L, since each leg is cut by the mitre plane through its corner and the cut adds
 * nothing (the plane passes through the axis, so the disc's offsets cancel). Every result is one valid closed solid.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { KernelSession } from '../src/session.js';
import { KernelError } from '../src/errors.js';
import type { KernelResult, ShapeToken } from '../src/contract.js';
import type { PlanarProfile, Vec3 } from '../src/types.js';

let s: KernelSession;
beforeAll(async () => {
  s = await KernelSession.create();
});
afterAll(() => s.disposeSync());

/** The index of the body edge whose midpoint is at `p`. Fails the test when no edge is there. */
function edgeAt(body: ShapeToken, edgeCount: number, p: Vec3, tol = 1e-6): number {
  let best = { i: -1, d: Infinity };
  for (let i = 0; i < edgeCount; i++) {
    const m = s.measure(body, 'edge', i);
    if (m.kind !== 'edge') continue;
    const d = Math.hypot(m.midpoint[0] - p[0], m.midpoint[1] - p[1], m.midpoint[2] - p[2]);
    if (d < best.d) best = { i, d };
  }
  expect(best.d, `an edge with its midpoint at ${p.join(', ')}`).toBeLessThan(tol);
  return best.i;
}

/** A block from the origin, dx by dy by dz. */
async function block(dx: number, dy: number, dz: number): Promise<{ token: ShapeToken; edges: number }> {
  const r = await s.run({ op: 'box', x: dx, y: dy, z: dz }, []);
  return { token: r.shape, edges: r.edges.length };
}

/**
 * A circle profile of radius r centred at `centre`, in the plane whose normal is `normal`, as two half-circle arcs. A swept
 * circle leaves a seam that one face meets twice, which the kernel refuses, so the document sweeps a circle as two arcs too.
 */
function circleAt(centre: Vec3, normal: Vec3, xDir: Vec3, radius: number): PlanarProfile {
  return {
    frame: { origin: centre, normal, xDir },
    outer: {
      kind: 'path',
      start: [radius, 0],
      segments: [
        { kind: 'arc', via: [0, radius], to: [-radius, 0], label: 'a' },
        { kind: 'arc', via: [0, -radius], to: [radius, 0], label: 'b' },
      ],
    },
  };
}

/** Sweeps one profile along a path token. The profile face is released here. */
async function sweepFrom(profile: PlanarProfile, path: ShapeToken, corner: 'mitre' | 'round' = 'mitre'): Promise<KernelResult> {
  const face = await s.run({ op: 'profileFace', profile }, []);
  try {
    return await s.run({ op: 'sweep', orientation: 'follow', corner }, [face.shape, path]);
  } finally {
    await s.release(face.shape);
  }
}

/** Valid, one closed solid with volume: the checks every edge sweep must pass. */
function expectOneSolid(r: KernelResult): void {
  expect(r.solids).toBe(1);
  expect(r.volume).toBeGreaterThan(0);
}

function within(actual: number, hand: number, relTol = 1e-3): void {
  expect(Math.abs(actual - hand) / Math.abs(hand), `volume ${actual} against hand ${hand}`).toBeLessThanOrEqual(relTol);
}

/** Runs `fn` and returns the kernel error it throws. Fails the test when nothing is thrown. */
async function refusedWith(fn: () => Promise<unknown>): Promise<KernelError> {
  try {
    await fn();
  } catch (e) {
    expect(e).toBeInstanceOf(KernelError);
    return e as KernelError;
  }
  throw new Error('expected the kernel to refuse');
}

describe('edge paths: an open chain of three top edges, mitred', () => {
  it('a round bead along three edges of a 40 x 30 x 20 block top has pi r^2 times the centre-line length, and its bounds', async () => {
    const b = await block(40, 30, 20);
    const e1 = edgeAt(b.token, b.edges, [20, 0, 20]);
    const e2 = edgeAt(b.token, b.edges, [40, 15, 20]);
    const e3 = edgeAt(b.token, b.edges, [20, 30, 20]);
    const path = await s.run({ op: 'edgePath', edges: [e1, e2, e3] }, [b.token]);
    // The profile sits on the chain end at (0, 0, 20), in the plane normal to the first edge (along +X).
    const bead = await sweepFrom(circleAt([0, 0, 20], [1, 0, 0], [0, 1, 0], 2), path.shape);
    expectOneSolid(bead);
    within(bead.volume!, Math.PI * 4 * 110);
    expect(bead.bounds.min[0]).toBeCloseTo(0, 3);
    // The mitred joint at (40, 0) bulges past the block's end face by the bead radius: the bead reaches x = 42.
    expect(bead.bounds.max[0]).toBeCloseTo(42, 3);
    expect(bead.bounds.min[1]).toBeCloseTo(-2, 3);
    expect(bead.bounds.max[1]).toBeCloseTo(32, 3);
    await s.release(bead.shape);
    await s.release(path.shape);
    await s.release(b.token);
  });
});

describe('edge paths refused in words', () => {
  it('three edges that meet at one corner are refused, and the refusal names the point', async () => {
    const b = await block(40, 30, 20);
    const top1 = edgeAt(b.token, b.edges, [20, 0, 20]);
    const top2 = edgeAt(b.token, b.edges, [40, 15, 20]);
    const vertical = edgeAt(b.token, b.edges, [40, 0, 10]);
    const err = await refusedWith(() => s.run({ op: 'edgePath', edges: [top1, top2, vertical] }, [b.token]));
    expect(err.reason).toBe('EDGES_NOT_CHAIN');
    expect(err.likelyCause).toMatch(/Three or more edges meet at \(40\.000, 0\.000, 20\.000\)/);
    await s.release(b.token);
  });

  it('two edges on opposite sides are two runs, and are refused as two runs', async () => {
    const b = await block(40, 30, 20);
    const front = edgeAt(b.token, b.edges, [20, 0, 20]);
    const back = edgeAt(b.token, b.edges, [20, 30, 20]);
    const err = await refusedWith(() => s.run({ op: 'edgePath', edges: [front, back] }, [b.token]));
    expect(err.reason).toBe('EDGES_NOT_CHAIN');
    expect(err.likelyCause).toMatch(/2 separate runs/);
    await s.release(b.token);
  });

  it('an edge picked twice is refused', async () => {
    const b = await block(40, 30, 20);
    const front = edgeAt(b.token, b.edges, [20, 0, 20]);
    const err = await refusedWith(() => s.run({ op: 'edgePath', edges: [front, front] }, [b.token]));
    expect(err.reason).toBe('EDGES_NOT_CHAIN');
    await s.release(b.token);
  });

  it('a profile in the middle of an open chain is refused: a sweep starts at an end of an open path', async () => {
    const b = await block(40, 30, 20);
    const e1 = edgeAt(b.token, b.edges, [20, 0, 20]);
    const e2 = edgeAt(b.token, b.edges, [40, 15, 20]);
    const path = await s.run({ op: 'edgePath', edges: [e1, e2] }, [b.token]);
    const err = await refusedWith(() => sweepFrom(circleAt([20, 0, 20], [1, 0, 0], [0, 1, 0], 2), path.shape));
    expect(err.reason).toBe('PROFILE_OFF_PATH');
    await s.release(path.shape);
    await s.release(b.token);
  });
});

describe('edge paths: closed loops and tangent chains', () => {
  it('a round bead round the whole top rim (a closed loop of four edges) has pi r^2 times the loop length', async () => {
    const b = await block(40, 30, 20);
    const edges = [
      edgeAt(b.token, b.edges, [20, 0, 20]),
      edgeAt(b.token, b.edges, [40, 15, 20]),
      edgeAt(b.token, b.edges, [20, 30, 20]),
      edgeAt(b.token, b.edges, [0, 15, 20]),
    ];
    const path = await s.run({ op: 'edgePath', edges }, [b.token]);
    // The profile sits on the loop's vertex at (0, 0, 20), in the plane normal to the first edge.
    const bead = await sweepFrom(circleAt([0, 0, 20], [1, 0, 0], [0, 1, 0], 2), path.shape);
    expectOneSolid(bead);
    within(bead.volume!, Math.PI * 4 * 140);
    await s.release(bead.shape);
    await s.release(path.shape);
    await s.release(b.token);
  });

  it('a bead along a rounded rim (a line, a fillet arc and a line: a tangent chain) has pi r^2 times its length', async () => {
    const b = await block(40, 30, 20);
    const rounded = await s.run({ op: 'fillet', radius: 5, edges: [{ input: 0, kind: 'edge', index: edgeAt(b.token, b.edges, [40, 0, 10]) }] }, [b.token]);
    const n = rounded.edges.length;
    const line1 = edgeAt(rounded.shape, n, [17.5, 0, 20]);
    // The kernel's edge midpoint is the centre of mass of the curve: for a quarter arc of radius 5 it is 4.5 mm from the centre.
    const arc = edgeAt(rounded.shape, n, [38.1831, 1.8169, 20], 1e-3);
    const line2 = edgeAt(rounded.shape, n, [40, 17.5, 20]);
    const path = await s.run({ op: 'edgePath', edges: [line1, arc, line2] }, [rounded.shape]);
    const bead = await sweepFrom(circleAt([0, 0, 20], [1, 0, 0], [0, 1, 0], 2), path.shape);
    expectOneSolid(bead);
    // Lines 35 and 25 mm, and a quarter arc of radius 5: 60 + 5 pi / 2 mm of centre line.
    within(bead.volume!, Math.PI * 4 * (60 + (5 * Math.PI) / 2));
    await s.release(bead.shape);
    await s.release(path.shape);
    await s.release(rounded.shape);
    await s.release(b.token);
  });

  it('a whole circle is refused: it closes on itself and cannot join other edges', async () => {
    const r = await s.run({ op: 'cylinder', radius: 3, height: 10 }, []);
    const n = r.edges.length;
    let rim = -1;
    for (let i = 0; i < n; i++) {
      const m = s.measure(r.shape, 'edge', i);
      if (m.kind === 'edge' && Math.abs(m.length - 2 * Math.PI * 3) < 1e-6) rim = i;
    }
    expect(rim).toBeGreaterThanOrEqual(0);
    const err = await refusedWith(() => s.run({ op: 'edgePath', edges: [rim] }, [r.shape]));
    expect(err.reason).toBe('EDGES_NOT_CHAIN');
    expect(err.likelyCause).toMatch(/closes on itself/);
    await s.release(r.shape);
  });
});
