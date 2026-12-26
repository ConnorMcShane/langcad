// Parts that go round in a loop: a second hinge on a part, and what then leads and follows.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compileProgram } from '@cad/document';
import { buildProgram, formatReport, posesOf, put, type Built } from '../src/index';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

const deg = Math.PI / 180;
const codes = (b: Built): string[] => b.report.diagnostics.map((d) => d.code);
const at = (b: Built, set: Record<string, number>, body: string, p: readonly [number, number, number]): readonly number[] => put(posesOf(b.mechanism, new Map(Object.entries(set))).get(body) ?? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], p);
/** A flat bar from place to place in the plane XY, at its own height, so that no bar meets another one. */
const bar = (name: string, z: number, a: readonly [number, number], b: readonly [number, number]): string =>
  `${name}_plane = plane(XY, offset: ${z} mm)\n${name}_sketch = sketch(on: ${name}_plane) { r = hull(circle(center: (${a}), diameter: 6 mm), circle(center: (${b}), diameter: 6 mm)) }\n${name} = extrude(${name}_sketch, distance: 3 mm)\n`;
const hinge = (id: string, body: string, on: string, p: readonly [number, number], more = ''): string => `${id} = hinge(${body}, on: ${on}, axis: Z, at: (${p}, 0)${more})\n`;

const BASE = bar('base', 0, [0, 0], [90, 0]);
/** A crank of 10 mm, a rod of 40 mm, and a slide: it stands at 50 with the crank straight out. */
const SLIDE = `model("A")\n${BASE}${bar('crank', 4, [0, 0], [10, 0])}${bar('rod', 8, [10, 0], [50, 0])}${bar('block', 12, [50, 0], [60, 0])}`;
const crank = hinge('turn', 'crank', 'base', [0, 0]);
const low = hinge('low', 'rod', 'crank', [10, 0]);
const high = hinge('high', 'rod', 'block', [50, 0]);
const run = 'run = slider(block, on: base, along: X, from: -20 mm, to: 0 mm)\n';

describe('a crank, a rod and a slide', () => {
  it('the crank goes round and round, and the slide goes to and fro', async () => {
    const b = await buildProgram(engine, SLIDE + crank + low + run + high);
    expect(codes(b)).toEqual([]);
    expect(b.mechanism.drives).toMatchObject([{ id: 'turn', from: 0, to: 2 * Math.PI }]);
    for (const a of [0, 1, 30, 90, 179, 180, 200, 270, 359, 360]) {
      const [c, s] = [Math.cos(a * deg), Math.sin(a * deg)];
      expect(at(b, { turn: a * deg }, 'block', [50, 0, 12])[0], `${a}`).toBeCloseTo(10 * c + Math.sqrt(1600 - (10 * s) ** 2), 3);
      const end = at(b, { turn: a * deg }, 'rod', [10, 0, 8]);
      expect(end[0]).toBeCloseTo(10 * c, 3);
      expect(end[1]).toBeCloseTo(10 * s, 3);
    }
    const [t] = b.report.motion!.travels;
    expect(t!.follows).toMatchObject([{ body: 'rod', unit: 'angle' }, { body: 'block', unit: 'length' }]);
    expect(formatReport('', b.report)).toMatch(/turn: crank turns from 0 deg to 360 deg: no part runs into another.*block goes along and slides between -20 mm and 0 mm/);
    // The rod holds the slide, so it does not come off.
    expect(b.report.openEnds ?? []).toEqual([]);
  });

  it('the order of the lines makes no difference, nor which side of a hinge is named first', async () => {
    const want = at(await buildProgram(engine, SLIDE + crank + low + run + high), { turn: 1 }, 'block', [50, 0, 12])[0]!;
    const turnedRound = hinge('high', 'block', 'rod', [50, 0]);
    for (const [i, joints] of [high + run + low + crank, run + high + low + crank, crank + low + turnedRound + run, crank + low + run + turnedRound, high + run + hinge('low', 'crank', 'rod', [10, 0]) + crank].entries()) {
      const b = await buildProgram(engine, SLIDE + joints);
      expect(codes(b), `${i}`).toEqual([]);
      expect(b.mechanism.drives.map((d) => d.id), `${i}`).toEqual(['turn']);
      expect(at(b, { turn: 1 }, 'block', [50, 0, 12])[0], `${i}`).toBeCloseTo(want, 3);
    }
  });

  it('what the slide would run into is found', async () => {
    const wall = bar('wall', 12, [38, 0], [38, 1]);
    const b = await buildProgram(engine, SLIDE + wall + crank + low + run + high);
    expect(b.report.diagnostics).toMatchObject([{ code: 'PARTS_COLLIDE', message: expect.stringContaining("'turn' at") }]);
  });

  it('a crank that cannot go round stops where the rod is stretched', async () => {
    // The rocker of 10 mm lets a crank of 30 mm swing to and fro only.
    const b = await buildProgram(engine, `model("A")\n${BASE}${bar('crank', 4, [0, 0], [0, 30])}${bar('rod', 8, [0, 30], [50, 10])}${bar('rocker', 4, [50, 0], [50, 10])}${hinge('turn', 'crank', 'base', [0, 0], ', from: -180 deg, to: 180 deg')}${hinge('low', 'rod', 'crank', [0, 30])}${hinge('swing', 'rocker', 'base', [50, 0])}${hinge('high', 'rod', 'rocker', [50, 10])}`);
    const [d] = b.mechanism.drives;
    expect(b.mechanism.drives).toHaveLength(1);
    expect(d).toMatchObject({ id: 'turn', ends: true });
    // At the ends the crank's pin is as far from the rocker's hinge as the rod and the rocker reach together, or apart.
    const rod = Math.hypot(50, 20);
    for (const v of [d!.from, d!.to]) {
      const pin = at(b, { turn: v }, 'crank', [0, 30, 4]);
      const far = Math.hypot(pin[0]! - 50, pin[1]!);
      expect(Math.min(Math.abs(far - rod - 10), Math.abs(far - rod + 10))).toBeLessThan(0.05);
    }
  });

  it('bars that stay parallel pass the place where they lie in one line', async () => {
    const b = await buildProgram(engine, `model("A")\n${BASE}${bar('left', 4, [0, 0], [0, 20])}${bar('right', 4, [60, 0], [60, 20])}${bar('top', 8, [0, 20], [60, 20])}${hinge('turn', 'left', 'base', [0, 0])}${hinge('other', 'right', 'base', [60, 0])}${hinge('a', 'top', 'left', [0, 20])}${hinge('b', 'top', 'right', [60, 20])}`);
    expect(b.mechanism.drives.map((d) => d.id)).toEqual(['turn']);
    for (const a of [80, 100, 200, 300]) expect(at(b, { turn: a * deg }, 'right', [60, 20, 4])[1], `${a}`).toBeCloseTo(20 * Math.cos(a * deg), 2);
  });
});

describe('a crank in a box', () => {
  /** An open box, and in it a disc with a pin pressed in and a cap on the pin. The box has a bore for the axle, which goes in last. */
  const program = (cap: string): string => `model("A")
box_s = sketch(on: XY) { r = rect(center: (0, 0), size: (60, 60)) }
box = extrude(box_s, distance: 50 mm)
hollow = shell(box, open: box.top, thickness: 3 mm)
bore_s = sketch(on: YZ) { c = circle(center: (0, 25), diameter: 8.3 mm) }
bore = extrude(bore_s, distance: 40 mm, cut: box)
disc_p = plane(YZ, offset: 18 mm)
disc_s = sketch(on: disc_p) {
  c = circle(center: (0, 25), diameter: 30 mm)
  hole_a = circle(center: (0, 25), diameter: 8.1 mm)
  hole_b = circle(center: (0, 35), diameter: 5.1 mm)
}
disc = extrude(disc_s, distance: 5 mm)
pin_p = plane(YZ, offset: 5 mm)
pin_s = sketch(on: pin_p) { c = circle(center: (0, 35), diameter: 5 mm) }
pin = extrude(pin_s, distance: 18 mm)
cap_p = plane(YZ, offset: ${cap})
cap_s = sketch(on: cap_p) {
  c = circle(center: (0, 35), diameter: 10 mm)
  hole_c = circle(center: (0, 35), diameter: 5.1 mm)
}
cap = extrude(cap_s, distance: 4 mm)
axle_s = sketch(on: disc_p) { c = circle(center: (0, 25), diameter: 8 mm) }
axle = extrude(axle_s, distance: 30 mm)
turn = hinge(disc, on: box, axis: X, at: (0, 0, 25))
pin_on = attach(pin, to: disc)
cap_on = attach(cap, to: disc)
axle_on = attach(axle, to: disc)
`;
  it('a cap on a pin is held by what the pin is in, and a cap in the air is not', async () => {
    expect(codes(await buildProgram(engine, program('6 mm')))).not.toContain('ATTACHED_APART');
    const b = await buildProgram(engine, program('-10 mm'));
    expect(b.report.diagnostics.filter((d) => d.code === 'ATTACHED_APART').map((d) => d.message)).toEqual([expect.stringContaining("'cap'")]);
  });
  it('the box stays, and what was put together on the table goes into it', async () => {
    const { fit } = (await buildProgram(engine, program('6 mm'))).report;
    expect(fit[0]!.body).toBe('box');
    expect(fit.find((s) => s.carries)).toMatchObject({ body: 'disc', out: 'Z', carries: ['pin', 'cap'] });
    expect(fit.at(-1)).toMatchObject({ body: 'axle', out: 'X' });
  });
});

describe('a second hinge that is no loop', () => {
  it('is refused where nothing could move, and the message says what a loop needs', () => {
    const said = (joints: string): string[] => compileProgram(SLIDE + joints).diagnostics.map((d) => `${d.code} ${d.severity}`);
    expect(said(crank + hinge('again', 'crank', 'base', [10, 0]))).toEqual(['TWO_JOINTS error']);
    expect(said(crank + 'crank_run = slider(crank, along: X, to: 5 mm)\n')).toEqual(['TWO_JOINTS error']);
    expect(said(run + 'more = slider(block, along: Y, to: 5 mm)\n')).toEqual(['TWO_JOINTS error']);
    expect(said(crank + low + high)).toEqual(['TWO_JOINTS error']);
  });
  it('is told when its axes do not go together', async () => {
    const b = await buildProgram(engine, SLIDE + crank + low + run + 'high = hinge(rod, on: block, axis: Y, at: (50, 0, 10))\n');
    expect(b.report.diagnostics.find((d) => d.code === 'JOINT_LOST')).toMatchObject({ severity: 'warning', message: expect.stringContaining('nothing can move any more') });
    expect(b.mechanism.loops).toBeUndefined();
  });
});
