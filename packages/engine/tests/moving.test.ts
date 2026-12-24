// Parts that move: where joints put the bodies, and what the check finds when they are turned and slid.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProgram, formatReport, posesOf, put, type Built } from '../src/index';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

const deg = Math.PI / 180;
const box = (name: string, x: number, y: number, z: number, size: readonly [number, number, number]): string =>
  `${name}_plane = plane(XY, offset: ${z} mm)\n${name}_sketch = sketch(on: ${name}_plane) { r = rect(center: (${x}, ${y}), size: (${size[0]}, ${size[1]})) }\n${name} = extrude(${name}_sketch, distance: ${size[2]} mm)\n`;
const codes = (b: Built): string[] => b.report.diagnostics.map((d) => d.code);
const at = (b: Built, set: Record<string, number>, body: string, p: readonly [number, number, number]): readonly number[] => put(posesOf(b.mechanism, new Map(Object.entries(set))).get(body)!, p).map((x) => Number(x.toFixed(4)) + 0);

describe('joints', () => {
  it('a lid turns about its hinge, and hits the box only when it goes the wrong way', async () => {
    const program = (range: string): string => `model("A")\n${box('base', 0, 0, 0, [40, 30, 20])}${box('lid', 0, 0, 20.4, [40, 30, 3])}lid_hinge = hinge(lid, on: base, axis: X, at: (0, 17, 20), ${range})\n`;
    const good = await buildProgram(engine, program('from: -110 deg, to: 0 deg'));
    expect(good.report.ok).toBe(true);
    expect(codes(good)).toEqual([]);
    expect(formatReport('', good.report)).toContain('lid_hinge: lid turns from -110 deg to 0 deg: no part runs into another');
    // Its parts are printed one by one, so where they stand says nothing about printing.
    expect(good.report.print.map((c) => c.name)).toEqual(['solid']);
    // Open by 90 degrees, the front edge of the lid stands up above the axis.
    expect(at(good, { lid_hinge: -90 * deg }, 'lid', [0, -13, 20])).toEqual([0, 17, 50]);
    const wrong = await buildProgram(engine, program('to: 110 deg'));
    expect(wrong.report.ok).toBe(true);
    expect(wrong.report.diagnostics).toMatchObject([{ code: 'PARTS_COLLIDE', severity: 'warning', message: expect.stringContaining("'base' runs into 'lid'") }]);
  });

  it('a slider goes along its line, takes along what is fixed to it, and stops at a wall', async () => {
    const program = (to: number): string => `model("A")\n${box('rail', 0, 0, 0, [100, 20, 5])}${box('wall', 45, 0, 5.5, [5, 20, 20])}${box('cart', -30, 0, 5.5, [20, 20, 5])}${box('mast', -30, 0, 10.5, [4, 4, 10])}run = slider(cart, on: rail, along: X, to: ${to} mm)\nmast_fit = attach(mast, to: cart)\n`;
    const free = await buildProgram(engine, program(60));
    expect(codes(free)).toEqual([]);
    expect(at(free, { run: 25 }, 'mast', [-30, 0, 11])).toEqual([-5, 0, 11]);
    expect(codes(await buildProgram(engine, program(65)))).toEqual(['PARTS_COLLIDE']);
  });

  it('an attached part that hangs in the air is found out', async () => {
    const program = (z: number): string => `model("A")\n${box('shaft', 0, 0, 0, [10, 10, 10])}${box('knob', 0, 0, z, [20, 20, 5])}fit = attach(knob, to: shaft)\n`;
    expect(codes(await buildProgram(engine, program(10)))).toEqual([]);
    expect(codes(await buildProgram(engine, program(10.3)))).toEqual([]);
    expect(codes(await buildProgram(engine, program(10.7)))).toEqual(['ATTACHED_APART']);
  });

  const gears = (more: string): string => `model("A")\na = sketch(on: XY) { pinion = gear(center: (0, 0), teeth: 12, module: 2 mm) }\nsmall = extrude(a, distance: 5 mm)\nb = sketch(on: XY) { wheel = gear(teeth: 24, ${more}) }\nlarge = extrude(b, distance: 5 mm)\ndrive = gears(small, large)\n`;
  it('gears turn each other by their teeth, the other way round', async () => {
    const pair = await buildProgram(engine, gears('meets: a.pinion'));
    expect(codes(pair)).toEqual([]);
    expect(pair.mechanism.drives).toMatchObject([{ id: 'drive', body: 'small', unit: 'angle' }]);
    // A quarter turn of the small one is an eighth of a turn back for the large one, about its own middle.
    const r = 10 * Math.SQRT1_2;
    expect(at(pair, { drive: 90 * deg }, 'large', [46, 0, 0])).toEqual([36 + r, -r, 0].map((x) => Number(x.toFixed(4))));
    expect(at(pair, { drive: 90 * deg }, 'small', [10, 0, 0])).toEqual([0, 10, 0]);
  });
  it('gears with their teeth in each other are found out', async () => {
    expect(codes(await buildProgram(engine, gears('module: 2 mm, center: (36, 0)')))).toContain('PARTS_OVERLAP');
  });

  it('two parts in one place are reported, and parts that only touch are not', async () => {
    const program = (z: number): string => `model("A")\n${box('one', 0, 0, 0, [20, 20, 10])}${box('two', 0, 0, z, [20, 20, 10])}`;
    expect(codes(await buildProgram(engine, program(10)))).toEqual([]);
    expect(codes(await buildProgram(engine, program(9)))).toEqual(['PARTS_OVERLAP']);
  });

  it('a joint of a body that was joined into another one says that it does nothing', async () => {
    const b = await buildProgram(engine, `model("A")\n${box('one', 0, 0, 0, [20, 20, 10])}${box('two', 0, 0, 10, [20, 20, 10])}turn = hinge(two, on: one, axis: Z)\nall = union(one, two)\n`);
    expect(b.report.diagnostics).toMatchObject([{ code: 'JOINT_LOST', message: expect.stringContaining("'two'") }]);
  });
});
