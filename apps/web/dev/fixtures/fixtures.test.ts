import { describe, expect, it } from 'vitest';
import { buildEdgeSegments, topologyCounts, triangleCount, validateDisplayMesh } from '../../src/viewport/display-mesh';
import { edgeOfSegment, faceOfTriangle } from '../../src/viewport/range-lookup';
import { BOX_EDGE, BOX_FACE, boxWithHole } from './box-hole';
import { uvSphere, MEDIUM_SPHERE } from './uv-sphere';

describe('box with hole fixture', () => {
  const box = boxWithHole();

  it('satisfies the DisplayMesh contract', () => {
    expect(validateDisplayMesh(box)).toEqual([]);
  });

  it('has seven faces, fourteen edges and ten vertices', () => {
    expect(topologyCounts(box)).toEqual({ faces: 7, edges: 14, vertices: 10 });
  });

  it('gives each face the triangle run the descriptor claims, and maps triangles back to faces', () => {
    const starts = Uint32Array.from(box.faces.map((f) => f.firstTriangle));
    const counts = Uint32Array.from(box.faces.map((f) => f.triangleCount));
    for (let f = 0; f < box.faces.length; f++) {
      const face = box.faces[f]!;
      expect(faceOfTriangle(starts, counts, face.firstTriangle)).toBe(f);
      expect(faceOfTriangle(starts, counts, face.firstTriangle + face.triangleCount - 1)).toBe(f);
    }
    expect(triangleCount(box)).toBe(box.faces.reduce((n, f) => n + f.triangleCount, 0));
  });

  it('has planar top and bottom faces facing +Z and -Z, and an inward hole wall', () => {
    expect(box.faces[BOX_FACE.top]!.descriptor.normal).toEqual([0, 0, 1]);
    expect(box.faces[BOX_FACE.bottom]!.descriptor.normal).toEqual([0, 0, -1]);
    expect(box.faces[BOX_FACE.hole]!.descriptor.surface).toBe('cylinder');
    expect(box.faces[BOX_FACE.hole]!.descriptor.radius).toBe(8);
  });

  it('winds every triangle so its geometric normal agrees with the stored vertex normal', () => {
    let disagree = 0;
    const p = box.positions;
    const n = box.normals;
    for (let t = 0; t < triangleCount(box); t++) {
      const [a, b, c] = [box.indices[t * 3]!, box.indices[t * 3 + 1]!, box.indices[t * 3 + 2]!];
      const ux = p[b * 3]! - p[a * 3]!;
      const uy = p[b * 3 + 1]! - p[a * 3 + 1]!;
      const uz = p[b * 3 + 2]! - p[a * 3 + 2]!;
      const vx = p[c * 3]! - p[a * 3]!;
      const vy = p[c * 3 + 1]! - p[a * 3 + 1]!;
      const vz = p[c * 3 + 2]! - p[a * 3 + 2]!;
      const cx = uy * vz - uz * vy;
      const cy = uz * vx - ux * vz;
      const cz = ux * vy - uy * vx;
      const dot = cx * n[a * 3]! + cy * n[a * 3 + 1]! + cz * n[a * 3 + 2]!;
      if (dot < 0) disagree++;
    }
    expect(disagree).toBe(0);
  });

  it('segments the edges so each segment belongs to one edge', () => {
    const seg = buildEdgeSegments(box);
    const total = seg.edgeSegmentCount.reduce((a, b) => a + b, 0);
    expect(seg.positions.length).toBe(total * 6);
    const firsts = Array.from(seg.edgeFirstSegment);
    expect(edgeOfSegment(seg.edgeFirstSegment, seg.edgeSegmentCount, firsts[BOX_EDGE.holeTop]!)).toBe(BOX_EDGE.holeTop);
    expect(edgeOfSegment(seg.edgeFirstSegment, seg.edgeSegmentCount, firsts[BOX_EDGE.backBottom]!)).toBe(BOX_EDGE.backBottom);
  });
});

describe('uv sphere fixture', () => {
  it('builds a valid mesh with about the requested triangle count', () => {
    const mesh = uvSphere(MEDIUM_SPHERE);
    expect(validateDisplayMesh(mesh)).toEqual([]);
    const tris = triangleCount(mesh);
    expect(tris).toBeGreaterThan(90_000);
    expect(tris).toBeLessThan(110_000);
    expect(mesh.faces.length).toBe(MEDIUM_SPHERE.patchesU * MEDIUM_SPHERE.patchesV);
  });
});
