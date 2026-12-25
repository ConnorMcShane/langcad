// Parts that are screwed together inside a case are put together first, and then go in as one.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { arranged, assemblyGuide, buildProgram, formatReport, guideSteps, partHints, type Built } from '../src/index';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

// A cap that is open below, and a floor under it. A plate is screwed to the floor from above, inside the cap; the floor is screwed on from below.
const CASE = `model("Case")
o = sketch(on: XY) { r = rect(center: (0, 0), size: (80, 80)) }
cap = extrude(o, distance: 40 mm)
i = sketch(on: XY) { r = rect(center: (0, 0), size: (60, 60)) }
room = extrude(i, distance: 35 mm, cut: cap)
low = plane(XY, offset: -5 mm)
f = sketch(on: low) { r = rect(center: (0, 0), size: (80, 80)) }
floor_plate = extrude(f, distance: 5 mm)
p = sketch(on: XY) { r = rect(center: (0, 0), size: (30, 30)) }
board = extrude(p, distance: 3 mm)
inner = screw("M3", length: 6 mm, at: [(10, 0, 3)], facing: Z)
outer = screw("M3", length: 12 mm, at: [(35, 35, -5), (-35, -35, -5)], facing: -Z)
h1 = sketch(on: XY) { a = circle(center: (10, 0), diameter: 3.4) }
c1 = extrude(h1, distance: 3 mm, cut: board)
h2 = sketch(on: low) { a = circle(center: (10, 0), diameter: 2.5) }
c2 = extrude(h2, distance: 5 mm, cut: floor_plate)
h3 = sketch(on: low) { a = circle(center: (35, 35), diameter: 3.4)
  b = circle(center: (-35, -35), diameter: 3.4) }
c3 = extrude(h3, distance: 5 mm, cut: floor_plate)
h4 = sketch(on: XY) { a = circle(center: (35, 35), diameter: 2.5)
  b = circle(center: (-35, -35), diameter: 2.5) }
c4 = extrude(h4, distance: 8 mm, cut: cap)
`;
const WIRES = 'inside = cable(from: (-10, 0, 3), to: (-20, -20, 0), diameter: 1 mm)\nacross = cable(from: (0, 10, 3), to: (0, 10, 35), diameter: 1 mm)\n';
const build = async (source: string): Promise<Built> => {
  const b = await buildProgram(engine, source);
  expect(b.report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return b;
};

describe('parts that go in as one', () => {
  it('the board is screwed to the floor before the floor closes the case', async () => {
    const b = await build(CASE);
    expect(b.report.fit.map((s) => [s.body, s.group, s.carries])).toEqual([
      ['cap', undefined, undefined],
      ['board', 'floor_plate', undefined],
      ['inner', 'floor_plate', undefined],
      ['floor_plate', undefined, ['board', 'inner']],
      ['outer', undefined, undefined],
    ]);
    expect(b.report.fit.some((s) => s.stuck)).toBe(false);
    expect(formatReport(CASE, b.report)).toContain('4. floor_plate with board, inner on it: goes in towards Z');
  });

  it('drawn apart, what is on the floor stays between the floor and the cap, and goes along when the floor is moved by hand', async () => {
    const b = await build(CASE);
    const z = (steps: Built['report']['fit'], id: string): number => steps.find((s) => s.body === id)!.offset[2];
    const fit = b.report.fit;
    expect(z(fit, 'floor_plate')).toBeLessThan(z(fit, 'board'));
    expect(z(fit, 'board')).toBeLessThan(z(fit, 'inner'));
    // The screw is clear of the cap, whose lowest point is at 0. Its head is on top of the board.
    expect(z(fit, 'inner') + 3).toBeLessThan(0);
    const moved = arranged(fit, new Map([['floor_plate', [0, 0, -500]]]));
    const by = -500 - z(fit, 'floor_plate');
    for (const id of ['board', 'inner']) expect(z(moved, id)).toBeCloseTo(z(fit, id) + by);
    expect(z(moved, 'cap')).toBe(0);
  });

  it('a wire inside the group is laid in there; one to the rest is joined just before the group goes in', async () => {
    const b = await build(CASE + WIRES);
    const fit = b.report.fit;
    const order = fit.map((s) => s.body);
    expect(fit.find((s) => s.body === 'inside')).toMatchObject({ group: 'floor_plate' });
    expect(fit.find((s) => s.body === 'across')).toMatchObject({ before: 'floor_plate' });
    expect(order.indexOf('across')).toBe(order.indexOf('floor_plate') - 1);
    expect(order.indexOf('inside')).toBeLessThan(order.indexOf('across'));
    expect(fit.find((s) => s.body === 'floor_plate')!.carries).toContain('inside');
    const hints = partHints(b.compiled.document, b.mechanism, b.result!.paramValues);
    expect(guideSteps(fit, hints).map((s) => s.fits.map((f) => f.body))).toContainEqual(['across', 'floor_plate']);
    const page = await assemblyGuide({ title: 'Case', bodies: b.meshes, names: new Map(b.report.bodies.map((x) => [x.id, x.name])), hints, parts: b.report.parts, drives: [] });
    expect(page.match(/Set the rest aside and take the/g)).toHaveLength(1);
    expect(page).toMatch(/while you join the wires\. Join the <strong>[^<]*<\/strong> at both ends\. Then put the <strong>[^<]*<\/strong>, with all that is on it, on the /);
    expect(/NaN|undefined/.exec(page.replace(/base64,[^"]*/g, ''))?.[0]).toBeUndefined();
  });
});
