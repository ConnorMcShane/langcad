// The display mesh built from a tessellation: face runs, vertex ownership, keys by position, and descriptors.
// The result must pass the contract's own validator, since the body catalog refuses anything else.

import { describe, expect, it } from 'vitest';
import type { BodyDisplayKeys, TessellatedBody, TrackedShape } from '@cad/document';
import { validateDisplayMesh } from '../viewport/display-mesh';
import { buildDisplayMesh } from './display-mesh-builder';

/** Two triangles on two faces, each with its own vertices, plus one edge polyline and two vertices. */
function tessellation(): TessellatedBody {
  const faceA = {
    index: 0,
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    indices: new Uint32Array([0, 1, 2]),
  };
  const faceB = {
    index: 1,
    positions: new Float32Array([0, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 1]),
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    indices: new Uint32Array([0, 1, 2, 1, 2, 3]),
  };
  return {
    faces: [faceA, faceB],
    edges: [{ index: 0, points: new Float32Array([0, 0, 0, 1, 0, 0]) }],
    vertices: [
      { index: 0, position: [0, 0, 0] },
      { index: 1, position: [1, 0, 0] },
    ],
  };
}

const tracked: TrackedShape = {
  aliases: new Map(),
  items: [
    { kind: 'face', index: 0, key: 'f1/cap:top', createdBy: 'f1', fingerprint: { type: 'face', geom: 'plane', area: 0.5, centroid: [0.33, 0.33, 0], axis: [0, 0, 1] } },
    { kind: 'face', index: 1, key: 'f1/lat:e1', createdBy: 'f1', fingerprint: { type: 'face', geom: 'cylinder', area: 3, centroid: [0, 0, 0], radius: 2 } },
    { kind: 'edge', index: 0, key: 'f1/cap:top&f1/lat:e1', createdBy: 'f1', fingerprint: { type: 'edge', geom: 'line', length: 1, centroid: [0.5, 0, 0], axis: [1, 0, 0] } },
  ],
};

const keys: BodyDisplayKeys = {
  bodyId: 'f1',
  revision: 3,
  faces: ['f1/cap:top', 'f1/lat:e1'],
  edges: ['f1/cap:top&f1/lat:e1'],
  vertices: ['v(a)', 'v(b)'],
  duplicates: [],
  unkeyed: [],
};

describe('buildDisplayMesh', () => {
  it('builds a mesh that passes the contract validator, with faces in position order and runs that do not overlap', () => {
    const mesh = buildDisplayMesh({ bodyId: 'f1', chordTolerance: 0.05, tessellation: tessellation(), keys, tracked });
    expect(validateDisplayMesh(mesh)).toEqual([]);
    expect(mesh.faces).toHaveLength(2);
    expect(mesh.faces[0]).toMatchObject({ firstTriangle: 0, triangleCount: 1, key: 'f1/cap:top' });
    expect(mesh.faces[1]).toMatchObject({ firstTriangle: 1, triangleCount: 2, key: 'f1/lat:e1' });
    // Face B's indices were shifted past face A's three vertices.
    expect(Array.from(mesh.indices.slice(3))).toEqual([3, 4, 5, 4, 5, 6]);
  });

  it('takes descriptors from the tracked fingerprints: plane normal, cylinder radius, line direction', () => {
    const mesh = buildDisplayMesh({ bodyId: 'f1', chordTolerance: 0.05, tessellation: tessellation(), keys, tracked });
    expect(mesh.faces[0]!.descriptor).toMatchObject({ surface: 'plane', normal: [0, 0, 1], area: 0.5 });
    expect(mesh.faces[1]!.descriptor).toMatchObject({ surface: 'cylinder', radius: 2 });
    expect(mesh.edges[0]!.descriptor).toMatchObject({ curve: 'line', length: 1, direction: [1, 0, 0] });
    expect(mesh.edges[0]!.key).toBe('f1/cap:top&f1/lat:e1');
  });

  it('carries the vertex keys, and the normals per vertex', () => {
    const mesh = buildDisplayMesh({ bodyId: 'f1', chordTolerance: 0.05, tessellation: tessellation(), keys, tracked });
    expect(mesh.vertexKeys).toEqual(['v(a)', 'v(b)']);
    expect(mesh.normals.length).toBe(mesh.positions.length);
    expect(Array.from(mesh.vertices)).toEqual([0, 0, 0, 1, 0, 0]);
  });

  it('a face with no tracked fingerprint still gets a mesh, with an unknown surface', () => {
    const mesh = buildDisplayMesh({ bodyId: 'f1', chordTolerance: 0.05, tessellation: tessellation(), keys, tracked: { aliases: new Map(), items: [] } });
    expect(validateDisplayMesh(mesh)).toEqual([]);
    expect(mesh.faces[0]!.descriptor.surface).toBe('other');
  });
});
