// A pattern and a mirror repeat any step that makes a solid: a loft, a revolve, a sweep and a gear with slanted teeth, as well as an extrude and a hole.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProgram, type Built } from '../src/index';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

const plate = 'model("A")\nb = sketch(on: XY) { o = rect(center: (0, 0), size: (120, 120)) }\nplate = extrude(b, distance: 5 mm)\n';
const top = 'lid = plane(XY, offset: 5 mm)\n';
const SEEDS: Record<string, string> = {
  loft: `${top}high = plane(XY, offset: 25 mm)\ns0 = sketch(on: lid) { o = circle(center: (40, 0), radius: 8 mm) }\ns1 = sketch(on: high) { o = circle(center: (40, 0), radius: 4 mm) }\nseed = loft(s0, s1, join: plate)\n`,
  revolve: 'r = sketch(on: XZ) {\n  o = path((40, 5), (48, 5), (44, 20), (40, 20))\n  a = line((40, 0), (40, 30), construction: true)\n}\nseed = revolve(r.o, axis: r.a, join: plate)\n',
  sweep: 'w = sketch(on: XZ) { way = path((40, 4), (40, 15), arc(to: (50, 25), through: (42.929, 22.071)), closed: false) }\nk = plane(XY, offset: 4 mm)\nc = sketch(on: k) { o = circle(center: (40, 0), radius: 3 mm) }\nseed = sweep(c, path: w, join: plate)\n',
  'gear with slanted teeth': `${top}t = sketch(on: lid) { g = gear(center: (40, 0), module: 1 mm, teeth: 16, helix: 20 deg) }\nseed = extrude(t, distance: 8 mm, join: plate)\n`,
};
const errors = (b: Built): string[] => b.report.diagnostics.filter((d) => d.severity === 'error').map((d) => `${d.code} ${d.message} ${d.hint ?? ''}`);
const volume = async (src: string): Promise<number> => {
  const b = await buildProgram(engine, src);
  expect(errors(b)).toEqual([]);
  expect(b.report.bodies).toHaveLength(1);
  expect(b.report.bodies[0]!.solids).toBe(1);
  return b.report.bodies[0]!.volume!;
};
const PLATE = 120 * 120 * 5;

describe.each(Object.keys(SEEDS))('a %s', (name) => {
  it('is repeated round an axis, along a line and in a mirror, each copy as large as the first', async () => {
    const src = plate + SEEDS[name]!;
    const one = (await volume(src)) - PLATE;
    expect(one).toBeGreaterThan(100);
    expect((await volume(`${src}all = circular_pattern(seed, about: Z, count: 3)\n`)) - PLATE).toBeCloseTo(3 * one, 0);
    expect((await volume(`${src}all = linear_pattern(seed, along: Y, count: 2, spacing: 30 mm)\n`)) - PLATE).toBeCloseTo(2 * one, 0);
    expect((await volume(`${src}all = mirror(seed, plane: YZ)\n`)) - PLATE).toBeCloseTo(2 * one, 0);
  });
});

it('a step that shapes edges is still refused, with what can be repeated', async () => {
  const b = await buildProgram(engine, `${plate}f = fillet(edges(plate, parallel: Z), radius: 5 mm)\nall = circular_pattern(f, about: Z, count: 3)\n`);
  expect(errors(b)[0]).toMatch(/PATTERN_SEED_UNSUPPORTED.*a revolve, a loft/);
});
