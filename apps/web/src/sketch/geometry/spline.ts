import type { Vec2 } from './vec2';

/** A Catmull–Rom interpolation through the sketch's spline points. */
export function sampleSpline(points: readonly Vec2[], stepsPerSpan = 12): Vec2[] {
  if (points.length < 2) return [...points];
  const out: Vec2[] = [points[0]!];
  for (let i = 0; i + 1 < points.length; i++) {
    const p0 = points[Math.max(0, i - 1)]!;
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const p3 = points[Math.min(points.length - 1, i + 2)]!;
    for (let j = 1; j <= stepsPerSpan; j++) {
      const t = j / stepsPerSpan;
      const t2 = t * t;
      const t3 = t2 * t;
      const at = (a: number, b: number, c: number, d: number): number =>
        0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push({ x: at(p0.x, p1.x, p2.x, p3.x), y: at(p0.y, p1.y, p2.y, p3.y) });
    }
  }
  return out;
}
