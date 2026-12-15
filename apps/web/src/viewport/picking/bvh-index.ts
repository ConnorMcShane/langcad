import { BufferAttribute, BufferGeometry, DoubleSide, FrontSide, Ray } from 'three';
import { MeshBVH, type SerializedBVH } from 'three-mesh-bvh';

/**
 * Triangle picking index on a bounding volume hierarchy (three-mesh-bvh, MIT).
 * The BVH is built in indirect mode, so it never reorders the render index buffer.
 * A hit's triangle index is therefore the index in the display mesh, which the
 * viewport maps to a face by range lookup.
 *
 * Building runs in a worker (see pick-index.worker.ts). The main thread only
 * deserializes the result, which is cheap, and raycasts.
 */

/** Transferable result of a BVH build. */
export interface PickIndexData {
  roots: ArrayBuffer[];
  indirectBuffer: Uint32Array | Uint16Array;
  /** Time the build took, in milliseconds, measured where it ran. */
  buildMs: number;
}

/** Builds the BVH for a triangle soup given as typed arrays. Pure, so it runs in a worker or in Node. */
export function buildPickIndexData(positions: Float32Array, indices: Uint32Array): PickIndexData {
  const t0 = now();
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setIndex(new BufferAttribute(indices, 1));
  const bvh = new MeshBVH(geometry, { indirect: true, setBoundingBox: false });
  const serialized: SerializedBVH = MeshBVH.serialize(bvh, { cloneBuffers: false });
  const indirect = serialized.indirectBuffer ?? new Uint32Array(0);
  geometry.dispose();
  return { roots: serialized.roots, indirectBuffer: indirect, buildMs: now() - t0 };
}

/**
 * Attaches a built index to the geometry of the body it was built for. Call
 * this with the same positions and indices the build used. Returns the BVH.
 */
export function attachPickIndex(geometry: BufferGeometry, data: PickIndexData): MeshBVH {
  // The version field is required by deserialize; it is present at runtime but missing from the typings.
  const serialized = { version: 1, roots: data.roots, index: null, indirectBuffer: data.indirectBuffer } as unknown as SerializedBVH;
  const bvh = MeshBVH.deserialize(serialized, geometry, { setIndex: false });
  return bvh;
}

export interface TriangleHit {
  /** Index into the display mesh's triangles. */
  triangle: number;
  /** Distance along the ray. */
  distance: number;
  x: number;
  y: number;
  z: number;
}

const scratchRay = new Ray();

/**
 * Nearest front-facing triangle hit between `near` and `far` along the ray, or null.
 * The ray is given in body space, which is world space because bodies have no transform.
 */
export function raycastTriangles(
  bvh: MeshBVH,
  origin: readonly [number, number, number],
  dir: readonly [number, number, number],
  near: number,
  far: number,
): TriangleHit | null {
  scratchRay.origin.set(origin[0], origin[1], origin[2]);
  scratchRay.direction.set(dir[0], dir[1], dir[2]);
  const hit = bvh.raycastFirst(scratchRay, FrontSide, near, far);
  if (!hit) return null;
  return {
    triangle: hit.faceIndex ?? -1,
    distance: hit.distance,
    x: hit.point.x,
    y: hit.point.y,
    z: hit.point.z,
  };
}

/**
 * Number of distinct surface crossings (both sides) along the ray beyond `minT`. For a
 * closed body, an odd count from a point means the point is inside the solid.
 */
export function countCrossings(
  bvh: MeshBVH,
  origin: readonly [number, number, number],
  dir: readonly [number, number, number],
  minT: number,
): number {
  scratchRay.origin.set(origin[0], origin[1], origin[2]);
  scratchRay.direction.set(dir[0], dir[1], dir[2]);
  const hits = bvh.raycast(scratchRay, DoubleSide);
  // A ray through a shared edge or vertex hits several triangles at one distance. Those are one crossing.
  const distances: number[] = [];
  for (const hit of hits) if (hit.distance > minT) distances.push(hit.distance);
  distances.sort((a, b) => a - b);
  let n = 0;
  let last = -Infinity;
  for (const d of distances) {
    if (d - last > 1e-7 * Math.max(1, d)) n++;
    last = d;
  }
  return n;
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
