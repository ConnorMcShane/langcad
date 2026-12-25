// A box whose corners are rounded no more than its walls are thick: the most common printed box there is. Volumes are hand values.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProgram, type Built } from '../src/index';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

const volume = (b: Built): number => b.report.bodies[0]!.volume!;
/** One solid, as large outside as it was before it was hollowed. */
const whole = (b: Built): void => {
  const { solids, min, max } = b.report.bodies[0]!;
  expect(solids).toBe(1);
  [-40, -25, 0].forEach((x, i) => expect(min[i]).toBeCloseTo(x, 4));
  [40, 25, 30].forEach((x, i) => expect(max[i]).toBeCloseTo(x, 4));
};
const area = (l: number, w: number, r: number): number => l * w - (4 - Math.PI) * r * r;
const box = (r: number, wall: number, more = ''): string => `model("A")\ns = sketch(on: XY) { o = rect(center: (0, 0), size: (80, 50), corner_radius: ${r} mm) }\nbox = extrude(s, distance: 30 mm)\nhollow = shell(box, thickness: ${wall} mm, open: box.top)\n${more}`;

describe('the shell of a body with tight corners', () => {
  it.each([[2, 2], [1, 2], [1.999, 2], [2.0005, 2], [0.5, 3], [4, 2]])('corners of %d mm with a wall of %d mm', async (r, wall) => {
    const b = await buildProgram(engine, box(r, wall));
    expect(b.report.diagnostics).toEqual([]);
    expect(volume(b)).toBeCloseTo(area(80, 50, r) * 30 - area(80 - 2 * wall, 50 - 2 * wall, Math.max(0, r - wall)) * (30 - wall), 0);
    whole(b);
  });

  it('its floor edges may be rounded too, and later steps still find its faces', async () => {
    const b = await buildProgram(engine, `model("A")
s = sketch(on: XY) { o = rect(center: (0, 0), size: (80, 50), corner_radius: 2 mm) }
box = extrude(s, distance: 30 mm)
soft = fillet(edges(box, near: (0, 25, 0)), radius: 2 mm)
hollow = shell(box, thickness: 2 mm, open: box.top)
d = sketch(on: box.bottom) { h = circle(center: (0, 0), diameter: 10 mm) }
drain = extrude(d, through: true, cut: box)
w = sketch(on: box.front) { h = circle(center: (0, 15), diameter: 8 mm) }
window = extrude(w, distance: 5 mm, cut: box)
`);
    expect(b.report.ok).toBe(true);
    whole(b);
  });

  it('a round cup with a rounded foot', async () => {
    const cup = (foot: string): string => `model("A")\ns = sketch(on: XY) { o = circle(center: (0, 0), diameter: 60 mm) }\ncup = extrude(s, distance: 40 mm)\n${foot}hollow = shell(cup, thickness: 3 mm, open: cup.top)\n`;
    const [sharp, soft] = [await buildProgram(engine, cup('')), await buildProgram(engine, cup('foot = fillet(edges(cup, kind: circle, near: (0, 30, 0)), radius: 2 mm)\n'))];
    expect(soft.report.ok).toBe(true);
    // The hollow is the same; only the outside loses its edge. That is (1 - pi/4) r^2, swept round by its centroid (Pappus).
    const r = 2;
    const lost = (1 - Math.PI / 4) * r * r * 2 * Math.PI * (30 - (r * (10 - 3 * Math.PI)) / (3 * (4 - Math.PI)));
    expect(volume(sharp) - volume(soft)).toBeCloseTo(lost, 0);
  });

  it('a wall that does not fit is still refused', async () => {
    const b = await buildProgram(engine, box(2, 26));
    expect(b.report.ok).toBe(false);
  });
});
