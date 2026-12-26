// A part that rests on another one and is pushed by it: where it lies is measured on the shapes, so it is tested on shapes that are known.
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
/** Things are drawn on XZ, 8 mm deep. The shaft runs along Y through (0, 0, 0). */
const part = (name: string, shape: string): string => `${name}_s = sketch(on: XZ) { r = ${shape} }\n${name} = extrude(${name}_s, distance: 8 mm, symmetric: true)\n`;
const FRAME = 'frame_p = plane(XZ, offset: 20 mm)\nframe_s = sketch(on: frame_p) { r = rect(center: (0, 0), size: (80, 80)) }\nframe = extrude(frame_s, distance: 4 mm)\n';
const TURN = 'turn = hinge(cam, on: frame, axis: -Y, at: (0, 0, 0))\n';
/** A disc of 10 mm radius, its middle 5 mm beside the shaft. */
const CAM = part('cam', 'circle(center: (5, 0), diameter: 20 mm)');
const FOOT = part('foot', 'rect(corner: (-20, 10), size: (40, 6))');
const toy = (cam: string, foot: string, range = 'from: -5 mm, to: 5 mm', more = ''): string => `model("A")\n${FRAME}${cam}${foot}${TURN}run = slider(foot, on: frame, along: Z, ${range})\nlift = rests(foot, on: cam)\n${more}`;

describe('a part that rests on a cam', () => {
  it('goes up and down as the outline of the cam says', async () => {
    const b = await buildProgram(engine, toy(CAM, FOOT));
    expect(codes(b)).toEqual([]);
    expect(b.mechanism.drives.map((d) => d.id)).toEqual(['turn']);
    // The axis -Y points at the one who looks from the front, so the cam goes anticlockwise there: up first.
    for (const a of [0, 7, 30, 90, 145, 180, 270, 333]) expect(at(b, { turn: a * deg }, 'foot', [0, 0, 10])[2], `${a}`).toBeCloseTo(10 + 5 * Math.sin(a * deg), 1);
    expect(formatReport('', b.report)).toMatch(/turn: cam turns from 0 deg to 360 deg: no part runs into another on the way.*foot goes along and slides between -5 mm and 5 mm/);
  });

  it('falls no further than its own slider lets it, and runs into the cam when that ends too early', async () => {
    const b = await buildProgram(engine, toy(CAM, FOOT, 'from: 0 mm, to: 5 mm'));
    expect(codes(b)).toEqual([]);
    expect(at(b, { turn: 270 * deg }, 'foot', [0, 0, 10])[2]).toBe(10);
    // That can be meant, so it is no warning, but the range that follows all the way is told.
    expect(formatReport('', b.report)).toMatch(/CHECK: foot hangs above cam for 4\d% of the way, because its own joint ends at 0 mm.*from: -5 mm, to: 5 mm/);
    expect(formatReport('', (await buildProgram(engine, toy(CAM, FOOT))).report)).not.toContain('hangs above');
    expect(codes(await buildProgram(engine, toy(CAM, FOOT, 'from: -5 mm, to: 2 mm')))).toEqual(['PARTS_COLLIDE']);
  });

  it('hangs under a cam as well, and takes along what is fixed to it', async () => {
    const b = await buildProgram(engine, toy(CAM, part('foot', 'rect(corner: (-20, -16), size: (40, 6))') + part('fish', 'rect(corner: (-20, -30), size: (10, 14))'), 'from: -5 mm, to: 5 mm', 'fish_on = attach(fish, to: foot)\n'));
    expect(codes(b)).toEqual([]);
    expect(at(b, { turn: 270 * deg }, 'fish', [-15, 0, -20])[2]).toBeCloseTo(-25, 1);
    expect(at(b, { turn: 90 * deg }, 'fish', [-15, 0, -20])[2]).toBeCloseTo(-15, 1);
  });

  it('a lever on a cam turns about its own hinge', async () => {
    // Its underside goes through its axis, 10 mm above the shaft: the middle of the disc is always 10 mm from it.
    const b = await buildProgram(engine, `model("A")\n${FRAME}${CAM}${part('lever', 'rect(corner: (-30, 10), size: (60, 5))')}${TURN}swing = hinge(lever, on: frame, axis: -Y, at: (-30, 0, 10), from: -40 deg, to: 40 deg)\nlift = rests(lever, on: cam)\n`);
    expect(b.mechanism.drives.map((d) => d.id)).toEqual(['turn']);
    expect(codes(b)).not.toContain('PARTS_COLLIDE');
    for (const a of [0, 40, 90, 200, 270]) {
      const [p, q] = [at(b, { turn: a * deg }, 'lever', [-30, 0, 10]), at(b, { turn: a * deg }, 'lever', [30, 0, 10])];
      const [x, z] = [5 * Math.cos(a * deg), 5 * Math.sin(a * deg)];
      const far = ((q[0]! - p[0]!) * (p[2]! - z) - (p[0]! - x) * (q[2]! - p[2]!)) / 60;
      expect(far, `${a}`).toBeCloseTo(10, 0);
      expect(Math.abs(far - 10), `${a}`).toBeLessThan(0.15);
    }
  });

  it('a steep side may drop a part, and cannot lift it', async () => {
    // Round for half a turn, then a wall of 8 mm.
    const snail = (way: 1 | -1): string => part('cam', `path((0, -10), arc(to: (0, 10), center: (0, 0), turn: ${way > 0 ? 'ccw' : 'cw'}), (0, 18), arc(to: (0, -10), center: (0, 4), turn: ${way > 0 ? 'ccw' : 'cw'}))`);
    const foot = part('foot', 'rect(corner: (-1, 18), size: (2, 20))');
    const [one, other] = [await buildProgram(engine, toy(snail(1), foot, 'from: -10 mm, to: 2 mm')), await buildProgram(engine, toy(snail(-1), foot, 'from: -10 mm, to: 2 mm'))];
    expect([one, other].map((b) => codes(b).includes('CAM_JAMS')).sort()).toEqual([false, true]);
  });
});

describe('what is no cam', () => {
  it('is told', async () => {
    const said = (source: string): string[] => compileProgram(source).diagnostics.map((d) => `${d.code} ${d.severity}`);
    const good = toy(CAM, FOOT);
    expect(said(good.replace(/run = .*\n/, ''))).toEqual(['RESTS_STILL error']);
    expect(said(good.replace('on: cam)\n', 'on: foot)\n'))).toEqual(['SAME_BODY error']);
    expect(said(`${good}again = rests(foot, on: frame)\n`)).toEqual(['TWO_JOINTS error']);
    const still = await buildProgram(engine, good.replace(TURN, ''));
    expect(still.report.diagnostics).toMatchObject([{ code: 'JOINT_LOST', message: expect.stringContaining("nothing moves 'cam'") }]);
    const beside = await buildProgram(engine, toy(CAM, part('foot', 'rect(corner: (30, 10), size: (8, 6))')));
    expect(beside.report.diagnostics).toMatchObject([{ code: 'JOINT_LOST', message: expect.stringContaining('never touch') }]);
  });
});
