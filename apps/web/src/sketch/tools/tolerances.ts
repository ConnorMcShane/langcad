/** Smallest length, in mm, that a tool accepts as a real segment, radius or side. */
export const MIN_LENGTH = 1e-4;

/** Message for three points that cannot define a circle or arc: either repeated, or on one line. */
export function threePointError(a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }): string {
  const same = (p: { x: number; y: number }, q: { x: number; y: number }) => Math.hypot(p.x - q.x, p.y - q.y) < MIN_LENGTH;
  if (same(a, b) || same(b, c) || same(a, c)) return 'Two of the points are the same. Click three different points.';
  return 'The three points lie on one line, or nearly so. Move the middle point further off the line.';
}
