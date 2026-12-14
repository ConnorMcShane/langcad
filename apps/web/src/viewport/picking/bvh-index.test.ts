import { describe, expect, it } from 'vitest';
import { attachPickIndex, buildPickIndexData, raycastTriangles } from './bvh-index';
import { BufferAttribute, BufferGeometry } from 'three';
import { boxWithHole, BOX_FACE, BOX_HALF, BOX_HEIGHT } from '../../../dev/fixtures/box-hole';
import { faceOfTriangle } from '../range-lookup';

const box = boxWithHole();
const starts = Uint32Array.from(box.faces.map((f) => f.firstTriangle));
const counts = Uint32Array.from(box.faces.map((f) => f.triangleCount));

function bvhFor(mesh = box) {
  const data = buildPickIndexData(mesh.positions, mesh.indices);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(mesh.positions, 3));
  geometry.setIndex(new BufferAttribute(mesh.indices, 1));
  return { bvh: attachPickIndex(geometry, data), data, geometry };
}

describe('BVH triangle picking', () => {
  it('does not reorder the render index buffer when it builds the BVH (indirect mode)', () => {
    const before = Uint32Array.from(box.indices);
    bvhFor();
    expect(Array.from(box.indices)).toEqual(Array.from(before));
  });

  it('returns the original triangle index, which maps to the top face by range lookup', () => {
    const { bvh } = bvhFor();
    // Straight down onto the top face, away from the hole.
    const hit = raycastTriangles(bvh, [-10, 0, BOX_HEIGHT + 50], [0, 0, -1], 0, Infinity);
    expect(hit).not.toBeNull();
    expect(hit!.distance).toBeCloseTo(50, 3);
    expect(hit!.z).toBeCloseTo(BOX_HEIGHT, 3);
    expect(faceOfTriangle(starts, counts, hit!.triangle)).toBe(BOX_FACE.top);
  });

  it('lets a ray pass through the through-hole and misses when nothing is behind it', () => {
    const { bvh } = bvhFor();
    expect(raycastTriangles(bvh, [0, 0, BOX_HEIGHT + 50], [0, 0, -1], 0, Infinity)).toBeNull();
  });

  it('hits the nearest front face from outside', () => {
    const { bvh } = bvhFor();
    const hit = raycastTriangles(bvh, [0, -BOX_HALF - 30, BOX_HEIGHT / 2], [0, 1, 0], 0, Infinity);
    expect(hit).not.toBeNull();
    expect(faceOfTriangle(starts, counts, hit!.triangle)).toBe(BOX_FACE.minusY);
    expect(hit!.distance).toBeCloseTo(30 + 0, 3);
  });

  it('honours the near and far range, so clipped geometry is not hit', () => {
    const { bvh } = bvhFor();
    // Approach the -X face from outside: it is 40 units away.
    const origin: [number, number, number] = [-60, 0, BOX_HEIGHT / 2];
    const dir: [number, number, number] = [1, 0, 0];
    expect(raycastTriangles(bvh, origin, dir, 0, 50)!.distance).toBeCloseTo(40, 3);
    expect(raycastTriangles(bvh, origin, dir, 0, 30)).toBeNull();
    // Past the outer face the ray crosses the hole and meets the inner wall at x = +8, 68 units away.
    expect(raycastTriangles(bvh, origin, dir, 45, 60)).toBeNull();
    expect(raycastTriangles(bvh, origin, dir, 45, Infinity)!.distance).toBeCloseTo(68, 3);
  });

  it('reports the build time and a transferable result', () => {
    const { data } = bvhFor();
    expect(data.buildMs).toBeGreaterThanOrEqual(0);
    expect(data.roots.length).toBeGreaterThan(0);
    expect(data.indirectBuffer.length).toBe(box.indices.length / 3);
  });
});
