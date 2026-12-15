/**
 * Picking while a body's pick index is still building. Until the BVH exists,
 * the body's triangles cannot be hit, so a ray that passes through the body
 * would reach the reference planes behind it. The guard reports how far along
 * a ray the body's bounds begin, so the viewport can refuse picks that would
 * fall through to something behind the pending body.
 */
import type { Vec3 } from '../camera-math';

export interface Bounds {
  readonly min: Vec3;
  readonly max: Vec3;
}

/** Axis-aligned bounds of a flat xyz position array. Null for an empty array. */
export function positionBounds(positions: ArrayLike<number>): Bounds | null {
  if (positions.length < 3) return null;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = positions[i + k]!;
      if (v < min[k]!) min[k] = v;
      if (v > max[k]!) max[k] = v;
    }
  }
  return { min: [min[0]!, min[1]!, min[2]!], max: [max[0]!, max[1]!, max[2]!] };
}

/**
 * Distance along the ray at which it enters the bounds, or null when it misses
 * them. A ray that starts inside the bounds enters at distance 0.
 */
export function rayBoundsEntry(b: Bounds, origin: Vec3, dir: Vec3): number | null {
  let tNear = -Infinity;
  let tFar = Infinity;
  for (let k = 0; k < 3; k++) {
    const o = origin[k]!;
    const d = dir[k]!;
    const lo = b.min[k]!;
    const hi = b.max[k]!;
    if (Math.abs(d) < 1e-12) {
      if (o < lo || o > hi) return null;
      continue;
    }
    let t1 = (lo - o) / d;
    let t2 = (hi - o) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tNear = Math.max(tNear, t1);
    tFar = Math.min(tFar, t2);
    if (tNear > tFar) return null;
  }
  if (tFar < 0) return null;
  return Math.max(tNear, 0);
}

/**
 * Time limit for a pick index. If it is still pending when the limit passes,
 * `onExpire` runs once, so a worker that never replies cannot block picking
 * for good. Returns a function that cancels the deadline.
 */
export function pickIndexDeadline(ms: number, isPending: () => boolean, onExpire: () => void): () => void {
  const handle = setTimeout(() => {
    if (isPending()) onExpire();
  }, ms);
  return () => clearTimeout(handle);
}
