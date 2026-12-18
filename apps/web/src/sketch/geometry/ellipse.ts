// An ellipse of the sketch as a closed polyline in plane coordinates (P8-07). Used for drawing and picking only: the solid is
// made by the kernel from the ellipse itself, never from this polyline.
import type { Vec2 } from './vec2';

export interface EllipseShape {
  readonly centre: Vec2;
  readonly majorRadius: number;
  readonly minorRadius: number;
  /** Radians, from the sketch x axis to the major axis. */
  readonly rotation: number;
}

/** The outline as `segments` points, the first not repeated. The polyline closes back on the first point. */
export function ellipseOutline(e: EllipseShape, segments = 128): Vec2[] {
  const cr = Math.cos(e.rotation);
  const sr = Math.sin(e.rotation);
  const out: Vec2[] = [];
  for (let i = 0; i < segments; i++) {
    const t = (2 * Math.PI * i) / segments;
    const x = e.majorRadius * Math.cos(t);
    const y = e.minorRadius * Math.sin(t);
    out.push({ x: e.centre.x + x * cr - y * sr, y: e.centre.y + x * sr + y * cr });
  }
  return out;
}
