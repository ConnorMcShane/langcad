import { describe, expect, it } from 'vitest';
import { boundsOf, buildEdgeSegments, validateDisplayMesh, type DisplayMesh } from './display-mesh';

const desc = { surface: 'plane' as const, area: 1, centroid: [0, 0, 0] as const };

/** A single triangle with one face and one edge. */
function triangleMesh(overrides: Partial<DisplayMesh> = {}): DisplayMesh {
  return {
    bodyId: 'tri',
    chordTolerance: 0.01,
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    indices: new Uint32Array([0, 1, 2]),
    faces: [{ firstTriangle: 0, triangleCount: 1, descriptor: { ...desc, centroid: [0.3, 0.3, 0] } }],
    edgePoints: new Float32Array([0, 0, 0, 1, 0, 0]),
    edges: [{ firstPoint: 0, pointCount: 2, descriptor: { curve: 'line', length: 1 } }],
    vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    ...overrides,
  };
}

describe('validateDisplayMesh', () => {
  it('accepts a valid mesh', () => {
    expect(validateDisplayMesh(triangleMesh())).toEqual([]);
  });

  it('rejects an index outside the vertex list', () => {
    const errors = validateDisplayMesh(triangleMesh({ indices: new Uint32Array([0, 1, 7]) }));
    expect(errors.join(' ')).toContain('outside');
  });

  it('rejects faces that overlap or run past the index buffer', () => {
    const overlap = triangleMesh({
      indices: new Uint32Array([0, 1, 2, 0, 1, 2]),
      faces: [
        { firstTriangle: 0, triangleCount: 2, descriptor: desc },
        { firstTriangle: 1, triangleCount: 1, descriptor: desc },
      ],
    });
    expect(validateDisplayMesh(overlap).join(' ')).toContain('overlaps');
    const past = triangleMesh({ faces: [{ firstTriangle: 0, triangleCount: 5, descriptor: desc }] });
    expect(validateDisplayMesh(past).join(' ')).toContain('runs past');
  });

  it('rejects a vertex shared between two faces, which the viewport needs to be unique per face', () => {
    const shared = triangleMesh({
      indices: new Uint32Array([0, 1, 2, 2, 1, 0]),
      faces: [
        { firstTriangle: 0, triangleCount: 1, descriptor: desc },
        { firstTriangle: 1, triangleCount: 1, descriptor: desc },
      ],
    });
    expect(validateDisplayMesh(shared).join(' ')).toContain('shared by faces');
  });

  it('rejects mismatched normals and non-finite coordinates', () => {
    expect(validateDisplayMesh(triangleMesh({ normals: new Float32Array(3) })).join(' ')).toContain('normals');
    const nan = triangleMesh({ positions: new Float32Array([0, 0, 0, Number.NaN, 0, 0, 0, 1, 0]) });
    expect(validateDisplayMesh(nan).join(' ')).toContain('finite');
  });

  it('rejects a body without an id', () => {
    expect(validateDisplayMesh(triangleMesh({ bodyId: '' })).join(' ')).toContain('no id');
  });
});

describe('buildEdgeSegments', () => {
  it('makes one segment per consecutive pair of points and never joins two edges', () => {
    const mesh = triangleMesh({
      edgePoints: new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0, 5, 5, 5, 6, 5, 5]),
      edges: [
        { firstPoint: 0, pointCount: 3, descriptor: { curve: 'bspline', length: 2 } },
        { firstPoint: 3, pointCount: 2, descriptor: { curve: 'line', length: 1 } },
      ],
    });
    const seg = buildEdgeSegments(mesh);
    expect(Array.from(seg.edgeSegmentCount)).toEqual([2, 1]);
    expect(Array.from(seg.edgeFirstSegment)).toEqual([0, 2]);
    // The second segment of edge 0 runs from (1,0,0) to (2,0,0); it does not reach (5,5,5).
    expect(Array.from(seg.positions.subarray(6, 12))).toEqual([1, 0, 0, 2, 0, 0]);
    expect(Array.from(seg.positions.subarray(12, 18))).toEqual([5, 5, 5, 6, 5, 5]);
  });

  it('gives an edge with fewer than two points no segments', () => {
    const mesh = triangleMesh({ edges: [{ firstPoint: 0, pointCount: 1, descriptor: { curve: 'line', length: 0 } }] });
    expect(buildEdgeSegments(mesh).positions.length).toBe(0);
  });
});

describe('boundsOf', () => {
  it('returns the axis-aligned box of the positions, or null when there are none', () => {
    expect(boundsOf(triangleMesh())).toEqual({ min: [0, 0, 0], max: [1, 1, 0] });
    expect(boundsOf(triangleMesh({ positions: new Float32Array(0) }))).toBeNull();
  });
});
