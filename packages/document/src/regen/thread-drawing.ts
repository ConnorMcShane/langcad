// A drawn thread (P7-03): the solid is not changed, and the thread is shown as a helix line on the cylinder it is drawn on.
// The line is computed here, as points, so the viewport only draws it. It is display geometry, not a cut.
import type { V3 } from '../contracts/kernel';

export interface ThreadDrawing {
  readonly origin: V3;
  readonly axis: V3;
  /** Radius of the cylinder the line is drawn on, mm. */
  readonly radius: number;
  readonly pitch: number;
  readonly length: number;
  readonly hand: 'right' | 'left';
  /** The line, from the start of the thread to its end. */
  readonly points: readonly V3[];
}

/** Points per turn of the drawn line. */
export const POINTS_PER_TURN = 24;

/** Two unit vectors perpendicular to a unit axis, for the circle the helix turns on. */
function basisOf(axis: V3): [V3, V3] {
  const ref: V3 = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const e1: V3 = [axis[1] * ref[2] - axis[2] * ref[1], axis[2] * ref[0] - axis[0] * ref[2], axis[0] * ref[1] - axis[1] * ref[0]];
  const l = Math.hypot(...e1);
  const u1: V3 = [e1[0] / l, e1[1] / l, e1[2] / l];
  const e2: V3 = [axis[1] * u1[2] - axis[2] * u1[1], axis[2] * u1[0] - axis[0] * u1[2], axis[0] * u1[1] - axis[1] * u1[0]];
  return [u1, e2];
}

/** The helix on a cylinder: `length` along the unit axis from `origin`, one turn every `pitch`, handed as given. */
export function threadHelixPoints(origin: V3, axis: V3, radius: number, pitch: number, length: number, hand: 'right' | 'left'): V3[] {
  const [e1, e2] = basisOf(axis);
  const turns = length / pitch;
  const n = Math.max(2, Math.ceil(turns * POINTS_PER_TURN) + 1);
  const sense = hand === 'right' ? 1 : -1;
  const out: V3[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / (n - 1)) * length;
    const a = sense * (2 * Math.PI * t) / pitch;
    const c = radius * Math.cos(a);
    const s = radius * Math.sin(a);
    out.push([
      origin[0] + axis[0] * t + c * e1[0] + s * e2[0],
      origin[1] + axis[1] * t + c * e1[1] + s * e2[1],
      origin[2] + axis[2] * t + c * e1[2] + s * e2[2],
    ]);
  }
  return out;
}
