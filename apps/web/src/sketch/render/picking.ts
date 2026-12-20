/**
 * Pixel picking of sketch geometry. Pure: the caller supplies the projection
 * from plane coordinates to canvas pixels, so this runs without a camera.
 */
import type { Id } from '../model/types';
import { sampleCurve } from '../geometry/curves';
import { ellipseOutline } from '../geometry/ellipse';
import { sampleSpline } from '../geometry/spline';
import type { ResolvedSketch } from '../geometry/resolve';
import { distToSegment, type Vec2 } from '../geometry/vec2';

export interface PixelPoint {
  readonly x: number;
  readonly y: number;
}

export interface SketchHit {
  readonly entityId: Id;
  readonly kind: 'point' | 'curve';
  /** Pixel distance from the pointer. */
  readonly distancePx: number;
}

/** Points within `pointPx` of the pointer win over curves within `curvePx`. Among equals, the nearest wins. */
export function pickSketch(
  sketch: ResolvedSketch,
  project: (p: Vec2) => PixelPoint,
  pointer: PixelPoint,
  pointPx = 7,
  curvePx = 6,
): SketchHit | null {
  let bestPoint: SketchHit | null = null;
  for (const [id, p] of sketch.points) {
    const q = project(p);
    const d = Math.hypot(q.x - pointer.x, q.y - pointer.y);
    if (d <= pointPx && (!bestPoint || d < bestPoint.distancePx)) bestPoint = { entityId: id, kind: 'point', distancePx: d };
  }
  if (bestPoint) return bestPoint;
  let bestCurve: SketchHit | null = null;
  for (const rc of sketch.curves) {
    const pts = sampleCurve(rc.curve, 0.05).map(project);
    for (let i = 0; i + 1 < pts.length; i++) {
      const d = distToPixelSegment(pointer, pts[i]!, pts[i + 1]!);
      if (d <= curvePx && (!bestCurve || d < bestCurve.distancePx)) bestCurve = { entityId: rc.entityId, kind: 'curve', distancePx: d };
    }
  }
  // P8-07: an ellipse is picked on its outline, like a curve.
  for (const el of sketch.ellipses) {
    const pts = ellipseOutline({ centre: el.centre, majorRadius: el.majorRadius, minorRadius: el.minorRadius, rotation: el.rotation }).map(project);
    for (let i = 0; i < pts.length; i++) {
      const d = distToPixelSegment(pointer, pts[i]!, pts[(i + 1) % pts.length]!);
      if (d <= curvePx && (!bestCurve || d < bestCurve.distancePx)) bestCurve = { entityId: el.entityId, kind: 'curve', distancePx: d };
    }
  }
  for (const spline of sketch.splines) {
    const pts = sampleSpline(spline.points).map(project);
    for (let i = 0; i + 1 < pts.length; i++) {
      const d = distToPixelSegment(pointer, pts[i]!, pts[i + 1]!);
      if (d <= curvePx && (!bestCurve || d < bestCurve.distancePx)) bestCurve = { entityId: spline.entityId, kind: 'curve', distancePx: d };
    }
  }
  for (const text of sketch.texts) for (const contour of text.contours) {
    const pts = contour.map(project);
    for (let i = 0; i + 1 < pts.length; i++) {
      const d = distToPixelSegment(pointer, pts[i]!, pts[i + 1]!);
      if (d <= curvePx && (!bestCurve || d < bestCurve.distancePx)) bestCurve = { entityId: text.entityId, kind: 'curve', distancePx: d };
    }
  }
  return bestCurve;
}

function distToPixelSegment(p: PixelPoint, a: PixelPoint, b: PixelPoint): number {
  return distToSegment(p, a, b);
}
