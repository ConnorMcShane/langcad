// The tangent chain a click takes for a sweep path (P7-06), on displayed edge polylines with hand geometry: a straight run, a
// smooth bend through an arc, a sharp corner, a junction and a closed loop.
import { describe, expect, it } from 'vitest';
import { tangentChainOf, type ChainMesh } from './sweep-edge-chain';

/** Builds the mesh of polylines: edge i is points[i], in order. */
function meshOf(edges: [number, number, number][][]): ChainMesh {
  const flat: number[] = [];
  const out: { firstPoint: number; pointCount: number }[] = [];
  for (const pts of edges) {
    out.push({ firstPoint: flat.length / 3, pointCount: pts.length });
    for (const p of pts) flat.push(p[0], p[1], p[2]);
  }
  return { edges: out, edgePoints: new Float32Array(flat) };
}

/** A straight polyline from a to b in n steps. */
function line(a: [number, number, number], b: [number, number, number], n = 4): [number, number, number][] {
  return Array.from({ length: n + 1 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n, a[2] + ((b[2] - a[2]) * i) / n] as [number, number, number]);
}

/** A quarter circle of radius r about (cx, cy), from angle a0 to a1 (radians), in the plane z = z. */
function arc(cx: number, cy: number, r: number, a0: number, a1: number, z = 0, n = 12): [number, number, number][] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / n;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a), z] as [number, number, number];
  });
}

describe('tangent chain of a click', () => {
  it('a straight edge with nothing meeting it is its own chain', () => {
    const m = meshOf([line([0, 0, 0], [10, 0, 0])]);
    expect(tangentChainOf(m, 0)).toEqual([0]);
  });

  it('a line, a smooth quarter arc and a line make one tangent chain, from any of its edges', () => {
    // A rounded corner: the line along x ends where the arc starts (tangent); the arc ends where the line along y starts.
    const m = meshOf([line([0, 0, 0], [30, 0, 0]), arc(30, 5, 5, -Math.PI / 2, 0), line([35, 5, 0], [35, 25, 0])]);
    expect(tangentChainOf(m, 0)).toEqual([0, 1, 2]);
    expect(tangentChainOf(m, 1)).toEqual([0, 1, 2]);
    expect(tangentChainOf(m, 2)).toEqual([0, 1, 2]);
  });

  it('a sharp 90 degree corner stops the chain: the two lines are separate chains', () => {
    const m = meshOf([line([0, 0, 0], [40, 0, 0]), line([40, 0, 0], [40, 30, 0])]);
    expect(tangentChainOf(m, 0)).toEqual([0]);
    expect(tangentChainOf(m, 1)).toEqual([1]);
  });

  it('a junction where three edges meet stops the chain at it', () => {
    const m = meshOf([line([0, 0, 0], [10, 0, 0]), line([10, 0, 0], [20, 0, 0]), line([10, 0, 0], [10, 10, 0])]);
    expect(tangentChainOf(m, 0)).toEqual([0]);
  });

  it('a closed loop of four arcs that run on smoothly is one chain of all four', () => {
    const m = meshOf([0, 1, 2, 3].map((k) => arc(0, 0, 5, (k * Math.PI) / 2, ((k + 1) * Math.PI) / 2)));
    expect(tangentChainOf(m, 2)).toEqual([0, 1, 2, 3]);
  });

  it('a closed rectangle of four lines has sharp corners, so each line is its own chain', () => {
    const m = meshOf([
      line([0, 0, 0], [40, 0, 0]),
      line([40, 0, 0], [40, 30, 0]),
      line([40, 30, 0], [0, 30, 0]),
      line([0, 30, 0], [0, 0, 0]),
    ]);
    expect(tangentChainOf(m, 2)).toEqual([2]);
  });

  it('an edge that turns back on itself (a reversed direction) does not join', () => {
    const m = meshOf([line([0, 0, 0], [10, 0, 0]), line([10, 0, 0], [0, 0, 0])]);
    expect(tangentChainOf(m, 0)).toEqual([0]);
  });
});
