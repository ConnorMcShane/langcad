import { describe, expect, it } from 'vitest';
import { volumeOf } from './display-mesh';
import type { DisplayMesh } from './display-mesh';

/** A 2 x 3 x 4 box with outward triangles. */
function box(): DisplayMesh {
  const [x, y, z] = [2, 3, 4];
  const v = [
    [0, 0, 0], [x, 0, 0], [x, y, 0], [0, y, 0],
    [0, 0, z], [x, 0, z], [x, y, z], [0, y, z],
  ];
  const quads = [
    [0, 3, 2, 1], // bottom, -z
    [4, 5, 6, 7], // top, +z
    [0, 1, 5, 4], // front, -y
    [2, 3, 7, 6], // back, +y
    [1, 2, 6, 5], // right, +x
    [0, 4, 7, 3], // left, -x
  ];
  const tris: number[] = [];
  for (const [a, b, c, d] of quads as number[][]) tris.push(a!, b!, c!, a!, c!, d!);
  return {
    bodyId: 'b',
    chordTolerance: 0.1,
    positions: new Float32Array(v.flat()),
    normals: new Float32Array(v.length * 3),
    indices: new Uint32Array(tris),
    faces: [],
    edgePoints: new Float32Array(0),
    edges: [],
    vertices: new Float32Array(0),
  } as DisplayMesh;
}

describe('volumeOf', () => {
  it('a closed box with outward faces has its volume, positive', () => {
    expect(volumeOf(box())).toBeCloseTo(24, 9);
  });
});
