/**
 * Tessellation on the real kernel. The mesh is checked against the B-rep it came from: per-face triangle
 * areas against face areas, mesh volume against the analytic volume, and edge polylines against edge lengths.
 * The maps (triangle to face, edge segment to edge) are checked for full coverage, not just for shape.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { KernelSession } from '../src/session.js';
import { KernelError } from '../src/errors.js';
import type { OutSubshape } from '../src/contract.js';
import type { TessellationResult } from '../src/types.js';
import { close } from './helpers.js';

let s: KernelSession;
beforeAll(async () => {
  s = await KernelSession.create();
});
afterAll(() => s.disposeSync());

function triangleArea(t: TessellationResult, k: number): number {
  const p = (i: number) => [t.positions[3 * i]!, t.positions[3 * i + 1]!, t.positions[3 * i + 2]!] as const;
  const [a, b, c] = [p(t.indices[3 * k]!), p(t.indices[3 * k + 1]!), p(t.indices[3 * k + 2]!)];
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const cx = u[1]! * v[2]! - u[2]! * v[1]!;
  const cy = u[2]! * v[0]! - u[0]! * v[2]!;
  const cz = u[0]! * v[1]! - u[1]! * v[0]!;
  return 0.5 * Math.hypot(cx, cy, cz);
}

/** Signed volume of the closed mesh (divergence theorem). Positive when the triangles face outward. */
function meshVolume(t: TessellationResult): number {
  let v = 0;
  const p = (i: number) => [t.positions[3 * i]!, t.positions[3 * i + 1]!, t.positions[3 * i + 2]!] as const;
  for (let k = 0; k < t.triangleCount; k++) {
    const [a, b, c] = [p(t.indices[3 * k]!), p(t.indices[3 * k + 1]!), p(t.indices[3 * k + 2]!)];
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
}

/** Triangles of each face, read back from the face ranges, and checked to cover every triangle once. */
function faceRanges(t: TessellationResult): { first: number; count: number }[] {
  const out: { first: number; count: number }[] = [];
  let next = 0;
  for (let f = 0; f < t.faceCount; f++) {
    const first = t.faceTriangles[2 * f]!;
    const count = t.faceTriangles[2 * f + 1]!;
    expect(first, `face ${f} starts where face ${f - 1} ends`).toBe(next);
    for (let k = first; k < first + count; k++) expect(t.triangleFace[k], `triangle ${k} maps to face ${f}`).toBe(f);
    out.push({ first, count });
    next += count;
  }
  expect(next).toBe(t.triangleCount);
  return out;
}

describe('box tessellation', () => {
  it('counts, index ranges and the triangle-to-face map cover the mesh exactly', async () => {
    const box = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const t = s.tessellate(box.shape, 0.1, 0.5);
    expect(t.faceCount).toBe(6);
    expect(t.edgeCount).toBe(12);
    expect(t.vertexCount).toBe(8);
    expect(t.indices.length).toBe(3 * t.triangleCount);
    expect(t.triangleFace.length).toBe(t.triangleCount);
    expect(t.faceTriangles.length).toBe(2 * t.faceCount);
    expect(t.vertexPositions.length).toBe(3 * t.vertexCount);
    // Each rectangle is two triangles, so the box has 12.
    expect(t.triangleCount).toBe(12);
    faceRanges(t);
    expect(Math.max(...t.indices)).toBeLessThan(t.positions.length / 3);
  });

  it('each face: its triangles sum to the face area; the mesh volume is the analytic 4000', async () => {
    const box = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const t = s.tessellate(box.shape, 0.1, 0.5);
    const faces = s.describe(box.shape).faces;
    const ranges = faceRanges(t);
    for (let f = 0; f < faces.length; f++) {
      let area = 0;
      for (let k = ranges[f]!.first; k < ranges[f]!.first + ranges[f]!.count; k++) area += triangleArea(t, k);
      close(area, faces[f]!.fingerprint.area ?? Number.NaN, 1e-5);
    }
    // Signed: the triangles face outward, so the divergence-theorem volume is positive.
    close(meshVolume(t), 4000, 1e-5);
  });

  it('normals are unit length at every vertex', async () => {
    const box = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const t = s.tessellate(box.shape, 0.1, 0.5);
    for (let i = 0; i < t.normals.length / 3; i++) {
      const n = Math.hypot(t.normals[3 * i]!, t.normals[3 * i + 1]!, t.normals[3 * i + 2]!);
      close(n, 1, 0, 1e-5);
    }
  });

  it('edge polylines: one range per edge, every segment inside its edge range, lengths sum to the edge lengths', async () => {
    const box = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const t = s.tessellate(box.shape, 0.1, 0.5);
    const edges: OutSubshape[] = s.describe(box.shape).edges;
    expect(t.edgePointRanges.length).toBe(2 * t.edgeCount);
    expect(t.segmentEdge.length).toBe(t.segmentIndices.length / 2);
    const lengthOf = new Float64Array(t.edgeCount);
    for (let sIdx = 0; sIdx < t.segmentEdge.length; sIdx++) {
      const e = t.segmentEdge[sIdx]!;
      const first = t.edgePointRanges[2 * e]!;
      const count = t.edgePointRanges[2 * e + 1]!;
      const a = t.segmentIndices[2 * sIdx]!;
      const b = t.segmentIndices[2 * sIdx + 1]!;
      expect(a >= first && a < first + count && b >= first && b < first + count, `segment ${sIdx} of edge ${e}`).toBe(true);
      const pa = [t.edgePoints[3 * a]!, t.edgePoints[3 * a + 1]!, t.edgePoints[3 * a + 2]!];
      const pb = [t.edgePoints[3 * b]!, t.edgePoints[3 * b + 1]!, t.edgePoints[3 * b + 2]!];
      lengthOf[e]! += Math.hypot(pb[0]! - pa[0]!, pb[1]! - pa[1]!, pb[2]! - pa[2]!);
    }
    for (let e = 0; e < t.edgeCount; e++) {
      expect(t.edgePointRanges[2 * e + 1], `edge ${e} has a polyline`).toBeGreaterThan(1);
      close(lengthOf[e]!, edges[e]!.fingerprint.length ?? Number.NaN, 1e-6);
    }
  });
});

describe('curved tessellation', () => {
  it('cylinder r = 4, h = 12: mesh area and volume are within 0.5% of 2 pi r (r + h) and pi r^2 h', async () => {
    const c = await s.run({ op: 'cylinder', radius: 4, height: 12 }, []);
    const t = s.tessellate(c.shape, 0.01, 0.1);
    expect(t.faceCount).toBe(3);
    const area = Array.from({ length: t.triangleCount }, (_, k) => triangleArea(t, k)).reduce((a, b) => a + b, 0);
    close(area, s.properties(c.shape).area, 5e-3);
    close(meshVolume(t), Math.PI * 16 * 12, 5e-3);
    faceRanges(t);
  });

  it('a mesh finer by deflection has more triangles and a closer volume', async () => {
    const c = await s.run({ op: 'sphere', radius: 5 }, []);
    const coarse = s.tessellate(c.shape, 0.5, 0.5);
    const fine = s.tessellate(c.shape, 0.02, 0.1);
    expect(fine.triangleCount).toBeGreaterThan(coarse.triangleCount);
    const exact = (4 / 3) * Math.PI * 125;
    expect(Math.abs(Math.abs(meshVolume(fine)) - exact)).toBeLessThan(Math.abs(Math.abs(meshVolume(coarse)) - exact));
  });
});

describe('tessellation input', () => {
  it('an angular deflection outside (0, pi) is INVALID_INPUT', async () => {
    const b = await s.run({ op: 'box', x: 1, y: 1, z: 1 }, []);
    for (const angular of [0, Math.PI, Number.NaN]) {
      let caught: unknown;
      try {
        s.tessellate(b.shape, 0.1, angular);
      } catch (e) {
        caught = e;
      }
      expect(caught, `angular ${angular}`).toBeInstanceOf(KernelError);
      expect((caught as KernelError).code).toBe('INVALID_INPUT');
    }
  });

  it('a stale token cannot be tessellated', async () => {
    const b = await s.run({ op: 'box', x: 1, y: 1, z: 1 }, []);
    await s.release(b.shape);
    expect(() => s.tessellate(b.shape, 0.1, 0.5)).toThrow(KernelError);
  });
});
