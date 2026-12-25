// Lofts between round outlines: cones, funnels, vases and twisted blades. A round face meets itself along a seam, which is no gap.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProgram, type Built } from '../src/index';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

const build = async (outlines: readonly (readonly [height: number, outline: string])[], more = '', plane = 'XY'): Promise<Built> =>
  buildProgram(engine, `model("A")\n${outlines.map(([h, o], i) => `p${i} = plane(${plane}, offset: ${h} mm)\ns${i} = sketch(on: p${i}) { o = ${o} }\n`).join('')}body = loft(${outlines.map((_, i) => `s${i}`).join(', ')})\n${more}`);
const circle = (r: number): string => `circle(center: (0, 0), radius: ${r} mm)`;
const ellipse = (a: number, b: number, turn: number): string => `ellipse(center: (0, 0), radii: (${a} mm, ${b} mm), rotation: ${turn} deg)`;
const volume = (b: Built): number => {
  expect(b.report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return b.report.bodies[0]!.volume!;
};
const cone = (r: number, q: number, h: number): number => ((Math.PI * h) / 3) * (r * r + r * q + q * q);

describe('lofts of round outlines', () => {
  it.each(['XY', 'XZ', 'YZ'])('two circles give a cone, on %s', async (plane) => {
    const b = await build([[0, circle(5)], [20, circle(7)]], '', plane);
    expect(volume(b)).toBeCloseTo(cone(5, 7, 20), 1);
    expect(b.report.bodies[0]!.solids).toBe(1);
  });

  it('a vase through three circles, and a funnel that is hollow', async () => {
    const vase = volume(await build([[0, circle(20)], [40, circle(30)], [80, circle(15)]]));
    expect(vase).toBeGreaterThan(cone(20, 15, 80));
    const funnel = await build([[0, circle(6)], [30, circle(30)]], 'open = shell(body, thickness: 2 mm, open: [body.start, body.end])\n');
    expect(volume(funnel)).toBeLessThan(cone(6, 30, 30) * 0.6);
  });

  it('its flat ends have names, and other steps can use them', async () => {
    const b = await build([[0, circle(10)], [30, circle(16)]], 'k = sketch(on: body.end) { h = circle(center: (0, 0), diameter: 8 mm) }\nbore = extrude(k, through: true, cut: body)\n');
    expect(volume(b)).toBeCloseTo(cone(10, 16, 30) - Math.PI * 16 * 30, 0);
  });

  it('ellipses keep their size on the way, whichever end of the long side comes first', async () => {
    const prism = Math.PI * 8 * 3 * 40;
    expect(volume(await build([[0, ellipse(8, 3, 0)], [40, ellipse(8, 3, 0)]]))).toBeCloseTo(prism, 0);
    // 10 degrees back is written as 170 degrees on: the loft must take the short way, not turn nearly half round.
    const [short, long] = [volume(await build([[0, ellipse(8, 3, 0)], [40, ellipse(8, 3, -10)]])), volume(await build([[0, ellipse(8, 3, 0)], [40, ellipse(8, 3, 170)]]))];
    expect(long).toBeCloseTo(short, 1);
    expect(short / prism).toBeGreaterThan(0.97);
  });

  it('a circle grows into an ellipse, and a twisted blade joins its hub', async () => {
    const v = volume(await build([[0, circle(5)], [20, ellipse(9, 4, 30)]]));
    expect(v).toBeGreaterThan(Math.PI * 25 * 20);
    expect(v).toBeLessThan(Math.PI * 36 * 20);
    const blade = await buildProgram(engine, `model("A")\nh = sketch(on: XY) { o = circle(center: (0, 0), diameter: 14 mm) }\nhub = extrude(h, distance: 20 mm)\n${[[5, 4.2, 1.2, 38], [20, 7.5, 1, 32], [45, 6.5, 0.8, 21], [62, 3.5, 0.6, 15]].map(([x, a, c, t], i) => `p${i} = plane(YZ, offset: ${x} mm)\nb${i} = sketch(on: p${i}) { e = ellipse(center: (0, 10), radii: (${a} mm, ${c} mm), rotation: ${t} deg) }\n`).join('')}blade = loft(b0, b1, b2, b3, join: hub)\nblades = circular_pattern(blade, about: Z, count: 3)\n`);
    expect(blade.report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(blade.report.bodies[0]!.solids).toBe(1);
  });

  it('an ellipse that turns too far at once is refused, with what to do', async () => {
    const b = await build([[0, ellipse(8, 3, 0)], [40, ellipse(8, 3, 80)]]);
    expect(b.report.diagnostics.find((d) => d.severity === 'error')).toMatchObject({ code: 'KERNEL_FAILED', hint: expect.stringContaining('Put another section between the two') });
  });
});
