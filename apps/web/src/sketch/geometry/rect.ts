import type { Vec2 } from './vec2';

/** The four corners of the axis-aligned rectangle with opposite corners a and c, in order: a, (c.x, a.y), c, (a.x, c.y). */
export function curvesOfRect(a: Vec2, c: Vec2): [Vec2, Vec2, Vec2, Vec2] {
  return [a, { x: c.x, y: a.y }, c, { x: a.x, y: c.y }];
}
