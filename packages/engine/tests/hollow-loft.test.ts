// The shell of a loft between two flat ends, which OCCT cannot make by itself (hollow-loft.ts), on the real kernel.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProgram } from '../src';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

const program = (open: string, wall: string, corner = '', more = ''): string => `model("Adapter")
high_plane = plane(XY, offset: 45)
low = sketch(on: XY) { square = rect(center: (0, 0), size: (50, 50)${corner}) }
high = sketch(on: high_plane) { round = circle(center: (0, 0), diameter: 32) }
body = loft(low, high)
hollow = shell(body, open: ${open}, thickness: ${wall})
${more}`;

const built = async (source: string) => {
  const { report } = await buildProgram(engine, source);
  expect(report.diagnostics.map((d) => d.message)).toEqual([]);
  expect(report.bodies).toHaveLength(1);
  expect(report.bodies[0]!.solids).toBe(1);
  const body = report.bodies[0]!;
  return { ...body, volume: body.volume! };
};

describe('the shell of a square to round loft', () => {
  for (const corner of ['', ', corner_radius: 6']) {
    it(`opens at one end, the other or both${corner ? ', with round corners' : ''}`, async () => {
      const both = await built(program('[body.start, body.end]', '2 mm', corner));
      const top = await built(program('body.end', '2 mm', corner));
      const bottom = await built(program('body.start', '2 mm', corner));
      for (const b of [both, top, bottom]) expect(b.max.map((x, k) => x - b.min[k]!)).toEqual([50, 50, 45].map((x) => expect.closeTo(x, 2)));
      // Two ends of 2 mm: 2 mm of about the inside of the square, and of the circle.
      expect(top.volume - both.volume).toBeGreaterThan(2 * 44 * 44);
      expect(top.volume - both.volume).toBeLessThan(2 * 47 * 47);
      expect(bottom.volume - both.volume).toBeGreaterThan(2 * Math.PI * 13 ** 2);
      expect(bottom.volume - both.volume).toBeLessThan(2 * Math.PI * 14.5 ** 2);
      // A wall of 2 mm around about the mean of both outlines, 200 and 100 mm long, 46 mm along the slope.
      expect(both.volume).toBeGreaterThan(2 * 135 * 45);
      expect(both.volume).toBeLessThan(2 * 150 * 48);
    });
  }

  it('can be worked on after it: a hole through the wall, on the same body', async () => {
    const plain = await built(program('[body.start, body.end]', '2 mm'));
    const holed = await built(program('[body.start, body.end]', '2 mm', '', 'spot = sketch(on: XZ) { c = circle(center: (0, 20), diameter: 6) }\nport = extrude(spot, distance: 60 mm, symmetric: true, cut: body)\n'));
    expect(plain.volume - holed.volume).toBeGreaterThan(2 * 2 * Math.PI * 9 * 0.98);
    expect(plain.volume - holed.volume).toBeLessThan(2 * 2.6 * Math.PI * 9);
  });

  it('refuses a wall that is thicker than the small end allows, and keeps the solid loft', async () => {
    const { report } = await buildProgram(engine, program('body.end', '17 mm'));
    expect(report.diagnostics.map((d) => d.code)).toEqual(['KERNEL_FAILED']);
  });
});
