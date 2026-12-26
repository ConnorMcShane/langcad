// Parts that move: where joints put the bodies, and what the check finds when they are turned and slid.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProgram, checkMotion, formatReport, posesOf, put, RECIPES, type Built } from '../src/index';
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
  it('a gear that is fixed to an axle turns the axle, and all that is on it', async () => {
    const program = (flip: string): string => `model("A")
${box('frame', 0, 30, 30, [10, 5, 5])}a_s = sketch(on: XZ) {
  a = gear(center: (0, 27), teeth: 20, module: 1 mm, play: 0.3 mm)
}
pinion = extrude(a_s, distance: 5 mm)
b_s = sketch(on: XZ) {
  b = gear(teeth: 34, module: 1 mm, meets: a_s.a, toward: -90 deg, play: 0.3 mm)
}
gear_b = extrude(b_s, distance: 5 mm)
w_plane = plane(XZ, offset: 10 mm)
w_s = sketch(on: w_plane) {
  c = circle(center: (0, 0), diameter: 30 mm)
}
wheel = extrude(w_s, distance: 6 mm)
x_s = sketch(on: w_plane) {
  c = circle(center: (0, 0), diameter: 4 mm)
}
axle = extrude(x_s, distance: 20 mm)
axle_turn = hinge(axle, on: frame, axis: ${flip}Y, at: (0, 0, 0))
gear_fit = attach(gear_b, to: axle)
wheel_fit = attach(wheel, to: axle)
pinion_turn = hinge(pinion, on: frame, axis: Y, at: (0, 0, 27))
drive = gears(pinion, gear_b)
`;
    for (const flip of ['', '-']) {
      const b = await buildProgram(engine, program(flip));
      expect(b.report.ok).toBe(true);
      // One thing to turn, not two that fight.
      expect(b.mechanism.drives.map((d) => d.id)).toEqual(['pinion_turn']);
      expect(codes(b)).not.toContain('PARTS_COLLIDE');
      const turn = { pinion_turn: 153 * deg };
      expect(at(b, turn, 'wheel', [10, -12, 0])).toEqual(at(b, turn, 'gear_b', [10, -12, 0]));
      // 20 / 34 of 153 degrees is 90, the other way round: about -Y, X goes to +Z.
      expect(at(b, turn, 'wheel', [10, -12, 0])).toEqual([0, -12, 10]);
    }
  });

  it('gears with their teeth in each other are found out', async () => {
    expect(codes(await buildProgram(engine, gears('module: 2 mm, center: (36, 0)')))).toContain('PARTS_OVERLAP');
  });

  const rack = (teeth: number, more: string, joints = 'drive = gears(small, bar)\n', size = 12): string => `model("A")\na = sketch(on: XY) { pinion = gear(center: (0, 0), teeth: ${size}, module: 2 mm) }\nsmall = extrude(a, distance: 5 mm)\nb = sketch(on: XY) { bar = rack(teeth: ${teeth}, meets: a.pinion${more}) }\nbar = extrude(b, distance: 5 mm)\n${joints}`;
  it('a gear slides a rack as far as its teeth go, on each side and with few or many teeth', async () => {
    for (const [teeth, way, size] of [[20, '', 12], [21, ', toward: -90 deg', 20], [20, ', toward: 90 deg', 9], [15, ', toward: 37 deg', 33]] as const) {
      const b = await buildProgram(engine, rack(teeth, way, undefined, size));
      expect(codes(b), `${teeth} teeth ${way}`).toEqual([]);
      expect(b.mechanism.drives).toMatchObject([{ id: 'drive', body: 'small', unit: 'angle', ends: true }]);
      const { from, to } = b.mechanism.drives[0]!;
      // Half a tooth stays on the gear at each end: all but one tooth of the length is travel.
      expect((to - from) * size).toBeCloseTo((teeth - 1) * 2 * Math.PI, 3);
    }
    // Seen from above, the gear turns to the left: its right side goes up, and its foot goes to the right.
    const right = await buildProgram(engine, rack(20, ''));
    expect(at(right, { drive: 90 * deg }, 'bar', [0, 0, 0])).toEqual([0, 18.8496, 0]);
    const below = await buildProgram(engine, rack(20, ', toward: -90 deg'));
    expect(at(below, { drive: 90 * deg }, 'bar', [0, 0, 0])).toEqual([18.8496, 0, 0]);
  });
  it('a rack keeps to the limits of its slider, whichever way that and the hinge of the gear look', async () => {
    for (const [along, axis, way] of [['X', 'Z', 1], ['-X', 'Z', 1], ['X', '-Z', -1], ['-X', '-Z', -1]] as const) {
      const b = await buildProgram(engine, rack(20, ', toward: -90 deg', `turn = hinge(small, axis: ${axis}, from: -180 deg, to: 180 deg)\nrun = slider(bar, along: ${along}, from: -10 mm, to: 10 mm)\ndrive = gears(small, bar)\n`));
      expect(codes(b)).toEqual([]);
      expect(b.mechanism.drives.map((d) => [d.id, Number((d.to * 12).toFixed(3))])).toEqual([['turn', 10]]);
      expect(at(b, { turn: 0.5 }, 'bar', [0, 0, 0])).toEqual([6 * way, 0, 0]);
    }
  });
  // The rack is one piece with the base. The gear is on a carriage that slides on the base.
  const rolling = (run: string, gear: string, more = ', join: carriage'): string => `model("A")\na_plane = plane(XY, offset: 1 mm)\na = sketch(on: a_plane) {\n pinion = gear(center: (0, 0), teeth: 12, module: 2 mm)\n bore = circle(center: (0, 0), diameter: 6 mm + sliding)\n}\nsmall = extrude(a, distance: 5 mm)\n${box('base', 0, 0, -4, [120, 80, 4])}b = sketch(on: XY) { bar = rack(teeth: 24, meets: a.pinion, toward: -90 deg) }\nbar = extrude(b, distance: 6 mm, join: base)\n${box('carriage', 0, 0, 7, [20, 20, 4])}axle_plane = plane(XY, offset: 2 mm)\naxle_s = sketch(on: axle_plane) { c = circle(center: (0, 0), diameter: 6 mm) }\naxle = extrude(axle_s, distance: 6 mm${more})\nrun = slider(carriage, on: base, ${run})\n${gear}\n`;
  const TURNS = 'turn = hinge(small, on: carriage, axis: Z, at: (0, 0, 7))\ndrive = gears(small, base)';
  it('a gear on a carriage rolls along a rack that stands still, whichever way the slider and the hinge look', async () => {
    for (const [along, way] of [['X', 1], ['-X', -1]] as const) for (const axis of ['Z', '-Z']) {
      const b = await buildProgram(engine, rolling(`along: ${along}, from: -30 mm, to: 30 mm`, TURNS.replace('axis: Z', `axis: ${axis}`)));
      expect(b.report.ok).toBe(true);
      expect(codes(b), `${along} ${axis}`).toEqual([]);
      expect(b.mechanism.drives.map((d) => [d.id, Number(d.from.toFixed(3)), Number(d.to.toFixed(3))])).toEqual([['run', -30, 30]]);
      // The rack is in front of it. 12 mm to the right is one radian, clockwise seen from above.
      const [x, y] = at(b, { run: 12 * way }, 'small', [12, 0, 1]);
      expect(x).toBeCloseTo(12 + 12 * Math.cos(1), 3);
      expect(y).toBeCloseTo(-12 * Math.sin(1), 3);
      expect(b.report.motion!.travels[0]!.rolls).toEqual([{ body: 'small', on: 'base', turns: expect.closeTo(60 / (24 * Math.PI), 3) }]);
    }
  });
  it('a slide without a stop is told, and one with a stop at each end is not', async () => {
    const ways = async (program: string): Promise<unknown> => {
      const b = await buildProgram(engine, program);
      expect(b.report.ok).toBe(true);
      return b.report.openEnds;
    };
    const free = rolling('along: X, from: -30 mm, to: 30 mm', TURNS);
    expect(await ways(free)).toEqual([{ drive: 'run', ways: ['X', '-X'] }]);
    expect(formatReport(free, (await buildProgram(engine, free)).report)).toMatch(/- run: .*no part stops it towards X or -X/);
    const wall = (id: string, x: number): string => box(id, x, 0, 0, [4, 20, 20]);
    expect(await ways(`${free}${wall('right', 50)}`)).toEqual([{ drive: 'run', ways: ['-X'] }]);
    expect(await ways(`${free}${wall('right', 50)}${wall('left', -50)}`)).toBeUndefined();
  });
  it('a rack that is a part of its own, attached to what the carriage slides on or standing beside it, is rolled along too', async () => {
    const own = (joint: string): string => rolling('along: X, from: -30 mm, to: 30 mm', TURNS.replace('gears(small, base)', 'gears(small, bar)')).replace(', join: base)', ')') + joint;
    for (const joint of ['rack_fit = attach(bar, to: base)\n', '']) {
      const b = await buildProgram(engine, own(joint));
      expect(codes(b), joint).toEqual([]);
      expect(b.report.motion!.travels[0]!.rolls).toMatchObject([{ body: 'small', on: 'bar' }]);
    }
    // A rack that goes along with the carriage is no rack to roll along.
    expect(codes(await buildProgram(engine, own('rack_fit = attach(bar, to: carriage)\n')))).not.toEqual([]);
    // The gear stands still, and so does the rack: its teeth are in the way.
    const held = await buildProgram(engine, rack(20, '', `${box('floor', 0, 0, -4, [120, 160, 4])}fit = attach(bar, to: floor)\ndrive = gears(small, bar)\n`));
    expect(codes(held)).toEqual(['RACK_HELD', 'PARTS_COLLIDE']);
  });
  it('a part that is no gear is not taken for one beside a rack', async () => {
    const cap = `cap_plane = plane(YZ, offset: 40 mm)\ncap_s = sketch(on: cap_plane) {\n r = rect(center: (0, 3), size: (60, 5))\n hole_c = circle(center: (24, 3), diameter: 2 mm)\n}\ncap = extrude(cap_s, distance: 4 mm)\n`;
    const b = await buildProgram(engine, `${rolling('along: X, to: 20 mm', TURNS)}${cap}cap_run = slider(cap, on: base, along: X, to: 5 mm)\n`);
    expect(b.report.ok).toBe(true);
    expect(b.report.diagnostics.filter((d) => d.hint?.includes('hinge(cap'))).toEqual([]);
  });
  it('the order of the joints makes no difference', async () => {
    const program = rolling('along: X, to: 30 mm', TURNS);
    const lines = program.trimEnd().split('\n');
    const joints = lines.slice(-3);
    for (const order of [[2, 1, 0], [1, 2, 0], [0, 2, 1]]) {
      const b = await buildProgram(engine, `${[...lines.slice(0, -3), ...order.map((i) => joints[i]!)].join('\n')}\n`);
      expect(codes(b), order.join()).toEqual([]);
      expect(b.report.motion!.travels[0]!.rolls).toHaveLength(1);
    }
  });
  it('it also rolls when it is fixed to an axle, and stops where the teeth end', async () => {
    const b = await buildProgram(engine, rolling('along: X, from: -200 mm, to: 200 mm', 'turn = hinge(axle, on: carriage, axis: Z, at: (0, 0, 7))\nfit = attach(small, to: axle)\ndrive = gears(small, base)', ''));
    expect(b.report.ok).toBe(true);
    expect(at(b, { run: 12 }, 'small', [0, 12, 1])[0]).toBeCloseTo(12 + 12 * Math.sin(1), 3);
    const { from, to } = b.mechanism.drives[0]!;
    expect(to - from).toBeCloseTo(23 * 2 * Math.PI, 3);
  });
  it('a gear that is taken along a rack and does not turn runs into its teeth, also when the steps are as long as the teeth', async () => {
    const far = 8 * 2 * Math.PI;
    const b = await buildProgram(engine, rolling(`along: X, from: -${far} mm, to: ${far} mm`, 'fit = attach(small, to: carriage)'));
    expect(codes(b)).toContain('PARTS_COLLIDE');
    expect(b.report.diagnostics.find((d) => d.code === 'PARTS_COLLIDE')!.hint).toMatch(/in place of attach.*gears\(small, base\)/);
    const turns = await buildProgram(engine, rolling('along: X, to: 20 mm', TURNS.split('\n')[0]!));
    expect(turns.report.diagnostics.find((d) => d.code === 'PARTS_COLLIDE')!.hint).toMatch(/Add this line: small_drive = gears\(small, base\)/);
    // A gear that cannot turn is refused, with what is missing. A carriage across the rack is not taken for one along it.
    expect((await buildProgram(engine, rolling('along: X, to: 20 mm', 'fit = attach(small, to: carriage)\ndrive = gears(small, base)'))).report.diagnostics).toMatchObject([{ code: 'JOINT_CIRCLE', hint: expect.stringContaining('hinge(gear') }]);
    expect((await buildProgram(engine, rolling('along: Y, to: 20 mm', TURNS))).report.diagnostics.find((d) => d.code === 'JOINT_LOST')!.message).toMatch(/slides another way than the rack/);
  });
  it('a rack with its teeth out of step, or drawn for another gear, is found out', async () => {
    const other = rack(20, ', toward: -90 deg', 'c = sketch(on: XY) { far = gear(center: (80, 0), teeth: 12, module: 2 mm) }\nfar = extrude(c, distance: 5 mm)\ndrive = gears(far, bar)\n').replace('toward: -90 deg', 'toward: 180 deg');
    expect((await buildProgram(engine, other)).report.diagnostics).toMatchObject([{ code: 'JOINT_LOST', message: expect.stringContaining('meets:') }]);
    expect(codes(await buildProgram(engine, `${rack(20, '')}wall = sketch(on: XY) { w = rect(corner: (5, 70), size: (30, 5)) }\nwall = extrude(wall, distance: 5 mm)\n`.replace('wall = extrude(wall', 'stop = extrude(wall')))).toContain('PARTS_COLLIDE');
  });

  it('a belt turns two pulleys the same way, lies free on their teeth, and is a part to buy', async () => {
    const b = await buildProgram(engine, RECIPES.find((r) => r.name === 'belt-drive')!.program);
    expect(codes(b)).toEqual([]);
    expect(b.report.parts).toContainEqual(expect.objectContaining({ get: 'buy', name: 'GT2 belt, closed, 250 mm (125 teeth), 6 mm wide' }));
    expect(b.report.motion!.travels).toMatchObject([{ drive: { id: 'motor_turn' }, hits: [], turns: [{ body: 'wheel', ratio: expect.closeTo(1 / 3, 6) }] }]);
    expect(formatReport('', b.report)).toContain('wheel turns 0.333 times as far, the same way round');
  });

  it('a worm turns its wheel without touching it, and turning the wrong way is found out', async () => {
    for (const [worm, across, wheel, more] of [['YZ', '-11', 'XY', ''], ['XZ', '7', 'XY', ', toward: 180 deg'], ['XY', '2', 'XZ', '']] as const) {
      const [spot, low] = wheel === 'XY' ? ['(3, 20)', 16] : ['(5, 9)', -13];
      const b = await buildProgram(engine, `model("W")\np = plane(${worm}, offset: ${across} mm)\na = sketch(on: p) {\n  s = worm(center: ${spot}, module: 1.5 mm, starts: 2)\n  bore = circle(center: s, diameter: 5 mm)\n}\nscrew = extrude(a, distance: 24 mm)\nq = plane(${wheel}, offset: ${low} mm)\ng = sketch(on: q) { w = gear(teeth: 16, meets: a.s${more}) }\nwheel = extrude(g, distance: 8 mm)\ndrive = gears(screw, wheel)\n`);
      expect(codes(b), worm).toEqual([]);
      expect(b.report.motion!.travels).toMatchObject([{ hits: [], turns: [{ body: 'wheel', across: true }] }]);
      // The bore stays a true cylinder: a shaft or a joint can use it.
      expect(b.report.bodies.find((x) => x.id === 'screw')!.round.map((r) => r.diameter)).toContain(5);
      const wrong = { ...b.mechanism, joints: b.mechanism.joints.map((j) => (j.kind === 'gears' ? { ...j, ratio: -j.ratio } : j)) };
      expect(checkMotion(wrong, b.meshes).travels[0]!.hits.length).toBeGreaterThan(0);
    }
  }, 60_000);

  it('slanted teeth of two gears fit each other', async () => {
    const b = await buildProgram(engine, 'model("H")\na = sketch(on: XY) { p = gear(center: (0, 0), teeth: 12, module: 2 mm, helix: 20 deg) }\nsmall = extrude(a, distance: 10 mm)\nb = sketch(on: XY) { w = gear(teeth: 18, meets: a.p, toward: 40 deg) }\nlarge = extrude(b, distance: 10 mm)\ndrive = gears(small, large)\n');
    expect(codes(b)).toEqual([]);
    expect(b.report.motion!.travels).toMatchObject([{ hits: [], turns: [{ ratio: expect.closeTo(-2 / 3, 6) }] }]);
    // Pushed straight in they would not go. Turned a little on the way they do.
    expect(b.report.fit[1]).toMatchObject({ out: expect.stringMatching(/Z$/) });
  }, 60_000);

  it('a part on a pin with no joint is asked about, with the line to add', async () => {
    const pin = (joint: string): string => `model("A")\n${box('base', 0, 0, 0, [30, 30, 5])}p = sketch(on: base.top) { p = circle(center: (4, 0), diameter: 6 mm) }\npost = extrude(p, distance: 9 mm, join: base)\nw_plane = plane(XY, offset: 6 mm)\nw = sketch(on: w_plane) {\n  rim = circle(center: (4, 0), diameter: 24 mm)\n  bore = circle(center: (4, 0), diameter: 6.4 mm)\n}\nwheel = extrude(w, distance: 6 mm)\n${joint}`;
    const b = await buildProgram(engine, pin(''));
    expect(codes(b)).toEqual(['NO_JOINT']);
    // The line it gives is right as it stands.
    const line = /add: (wheel_turn = hinge\(.*?\)\)), with/.exec(b.report.diagnostics[0]!.hint!)![1]!;
    const turned = await buildProgram(engine, pin(`${line}\n`));
    expect(codes(turned)).toEqual([]);
    expect(at(turned, { wheel_turn: 90 * deg }, 'wheel', [14, 0, 6])).toEqual([4, 10, 6]);
    // One extrude of two wheels is one part, and cannot turn about two axes.
    const two = `model("A")\ns = sketch(on: XZ) {\n  a = circle(center: (-20, 12), diameter: 4 mm)\n  b = circle(center: (20, 12), diameter: 4 mm)\n  c = rect(center: (0, 12), size: (30, 6))\n}\nbody_sketch = sketch(on: XZ) { o = rect(center: (0, 12), size: (60, 8)) }\nbody = extrude(body_sketch, distance: 20 mm)\nrods = extrude(s, distance: 40 mm, join: body)\nw_plane = plane(XZ, offset: 25 mm)\nw = sketch(on: w_plane) {\n  a = circle(center: (-20, 12), diameter: 20 mm)\n  a_bore = circle(center: (-20, 12), diameter: 4.5 mm)\n  b = circle(center: (20, 12), diameter: 20 mm)\n  b_bore = circle(center: (20, 12), diameter: 4.5 mm)\n}\nwheels = extrude(w, distance: 6 mm)\n`.replace('  c = rect(center: (0, 12), size: (30, 6))\n', '');
    expect(codes(await buildProgram(engine, two))).toContain('TURNS_IN_PIECES');
  });

  it('gears that were each put in place by hand hear how their teeth are fitted', async () => {
    const pair = (second: string): string => `model("A")\na = sketch(on: XY) { big = gear(teeth: 36, module: 1 mm, center: (0, 0)) }\nwheel = extrude(a, distance: 6 mm)\nb = sketch(on: XY) { small = gear(teeth: 10, ${second}) }\npinion = extrude(b, distance: 6 mm)\nrun = gears(pinion, wheel)\n`;
    const byHand = await buildProgram(engine, pair('module: 1 mm, center: (23, 0)'));
    expect(byHand.report.diagnostics).toMatchObject([{ code: 'PARTS_OVERLAP', hint: expect.stringMatching(/Draw small with meets: a\.big/) }]);
    expect(codes(await buildProgram(engine, pair('meets: a.big')))).toEqual([]);
  });

  it('says what hangs lower than the wheels, and nothing when it stands on them', async () => {
    const cart = (low: number): string => {
      const wheel = (id: string, x: number): string => `${id}_plane = plane(XZ, offset: 20 mm)\n${id}_s = sketch(on: ${id}_plane) {\n  rim = circle(center: (${x}, 10), diameter: 20 mm)\n  bore = circle(center: (${x}, 10), diameter: 4 mm)\n}\n${id} = extrude(${id}_s, distance: 5 mm)\n${id}_turn = hinge(${id}, on: deck, axis: Y, at: (${x}, 0, 10))\n`;
      return `model("A")\n${box('deck', 0, 0, low, [60, 30, 30 - low])}${wheel('front', 20)}${wheel('back', -20)}`;
    };
    const hangs = await buildProgram(engine, cart(-3));
    expect(hangs.report.below).toEqual({ wheels: ['front', 'back'], lower: [{ id: 'deck', by: expect.closeTo(3, 3) }] });
    expect(formatReport('', hangs.report)).toMatch(/CHECK: deck hangs 3 mm lower than front, back/);
    expect((await buildProgram(engine, cart(4))).report.below).toBeUndefined();
  });

  it('a hinge whose pin cannot be pushed through says what is in its way', async () => {
    // Two ears of the base with the tongue of the arm between them. The arm has a cheek that covers the hole of one ear, or not.
    const program = (cheek: string): string => `model("A")\n${box('base', 0, 0, 0, [60, 30, 4])}ears = sketch(on: YZ) {\n  ear = rect(center: (0, 10), size: (10, 20))\n  bore = circle(center: (0, 14), diameter: 3.3 mm)\n}\near = extrude(ears, distance: 5 mm)\near_r = move(ear, by: (10 mm, 0, 0), copy: true)\near_l = move(ear, by: (-15 mm, 0, 0))\nstand = union(base, ear_r, ear_l)\narm_plane = plane(YZ, offset: -8 mm)\ntongue = sketch(on: arm_plane) { o = circle(center: (0, 14), diameter: 9 mm) }\narm = extrude(tongue, distance: 16 mm)\nbore_s = sketch(on: arm_plane) { o = circle(center: (0, 14), diameter: 3.3 mm) }\narm_bore = extrude(bore_s, distance: 16 mm, cut: arm)\n${cheek}turn = hinge(arm, on: stand, axis: X, at: (0, 0, 14), from: 0 deg, to: 10 deg)\n`;
    expect(codes(await buildProgram(engine, program('')))).toEqual([]);
    const cheek = 'cheek_plane = plane(YZ, offset: 8 mm)\ncheek_s = sketch(on: cheek_plane) { o = circle(center: (0, 14), diameter: 9 mm) }\ncheek = extrude(cheek_s, distance: 1.5 mm, join: arm)\n';
    const b = await buildProgram(engine, program(cheek));
    expect(codes(b)).toEqual(['PIN_BLOCKED']);
    expect(program(cheek).slice(b.report.diagnostics[0]!.span.start)).toMatch(/^turn = hinge/);
    expect(b.report.diagnostics[0]!.message).toMatch(/'turn'.*'arm' stands in the line between them, near x 8/);
  });

  it('a wheel beside a post has nothing to turn on, until a pin goes through it', async () => {
    const program = (pin: string): string => `model("A")\n${box('post', 0, 0, 0, [6, 10, 40])}side = plane(YZ, offset: 4 mm)\nwheel_s = sketch(on: side) { o = circle(center: (0, 30), diameter: 20 mm)${pin === '' ? '' : '\n h = circle(center: (0, 30), diameter: 4 mm + sliding)'}\n}\nwheel = extrude(wheel_s, distance: 5 mm)\n${pin}turn = hinge(wheel, on: post, axis: X, at: (4, 0, 30))\n`;
    const bare = await buildProgram(engine, program(''));
    expect(codes(bare)).toEqual(['NO_PIVOT']);
    expect(bare.report.diagnostics[0]!.message).toMatch(/no pin and no hole on its axis in 'post'/);
    const pinned = await buildProgram(engine, program('pin_plane = plane(YZ, offset: 3 mm)\npin_s = sketch(on: pin_plane) { p = circle(center: (0, 30), diameter: 4 mm) }\npin = extrude(pin_s, distance: 8 mm, join: post)\n'));
    expect(pinned.report.ok).toBe(true);
    expect(codes(pinned)).not.toContain('NO_PIVOT');
  });

  it('a motor turns nothing when its shaft ends before the part', async () => {
    const program = (x: number, more = ''): string => `model("A")\nservo = motor("SG90", at: (0, 0, 30), facing: +X)\nside = plane(YZ, offset: ${x} mm)\narm_s = sketch(on: side) { o = rect(center: (0, 45), size: (14, 50)) }\narm = extrude(arm_s, distance: 8 mm)\nbore_s = sketch(on: side) { h = circle(center: (0, 30), diameter: 4.8 mm + tight) }\nbore = extrude(bore_s, distance: 6 mm, cut: arm)\n${more}turn = hinge(arm, on: servo, axis: X, at: (0, 0, 30))\n`;
    const short = await buildProgram(engine, program(13));
    expect(codes(short)).toEqual(['OFF_SHAFT']);
    expect(short.report.diagnostics[0]!.message).toMatch(/the shaft of 'servo' does not reach 'arm': it ends 1\.9 mm before 'arm' begins/);
    const on = await buildProgram(engine, program(7.5));
    expect(on.report.ok).toBe(true);
    expect(codes(on)).toEqual([]);
    // A horn on the shaft, fixed to the arm, carries it along.
    const horn = 'horn_plane = plane(YZ, offset: 7.5 mm)\nhorn_s = sketch(on: horn_plane) { o = circle(center: (0, 30), diameter: 12 mm)\n h = circle(center: (0, 30), diameter: 4.8 mm + tight)\n}\nhorn = extrude(horn_s, distance: 5.5 mm)\nhold = attach(horn, to: arm)\n';
    const carried = await buildProgram(engine, program(13, horn));
    expect(carried.report.ok).toBe(true);
    expect(codes(carried)).not.toContain('OFF_SHAFT');
  });

  it('a part that is attached and only lies there is noted, and one with a peg, a pocket or a screw is not', async () => {
    const on = (top: string, more = ''): Promise<Built> => buildProgram(engine, `model("A")\n${box('base', 0, 0, 0, [60, 60, 10])}${more}top = plane(XY, offset: 10 mm)\npad_s = sketch(on: top) { r = rect(center: (0, 0), size: (20, 20)) }\npad = extrude(pad_s, distance: 5 mm)\n${top}fix = attach(pad, to: base)\n`);
    const noted = (b: Built): boolean => { expect(b.report.ok).toBe(true); return /CHECK: pad only lies against base: no screw, pin or pocket holds it/.test(formatReport('', b.report)); };
    const HOLE = 'hole_s = sketch(on: XY) { c = circle(center: (0, 0), diameter: 6 mm + tight) }\nhole_cut = extrude(hole_s, distance: 10 mm, cut: base)\n';
    const PEG = 'low = plane(XY, offset: 2 mm)\npeg_s = sketch(on: low) { c = circle(center: (0, 0), diameter: 6 mm) }\npeg = extrude(peg_s, distance: 9 mm, join: pad)\n';
    expect(noted(await on(''))).toBe(true);
    expect(noted(await on(PEG, HOLE))).toBe(false);
    expect(noted(await on('bolt = screw("M3", length: 12 mm, at: (5, 5, 15))\nway_s = sketch(on: XY) { c = circle(center: (5, 5), diameter: 3.4 mm) }\nway = extrude(way_s, distance: 20 mm, cut: pad)\n'))).toBe(false);
  });

  it('a motor that nothing holds is named, until it has screws, or is attached, or is shut in', async () => {
    const program = (more = '', walls = ''): string => `model("A")\n${box('base', 0, 0, 0, [80, 80, 4])}servo = motor("SG90", at: (0, 0, 40), facing: +Z)\ndisc_plane = plane(XY, offset: 47 mm)\ndisc_s = sketch(on: disc_plane) {\n o = circle(center: (0, 0), diameter: 30 mm)\n h = circle(center: (0, 0), diameter: 4.8 mm + tight)\n}\ndisc = extrude(disc_s, distance: 4 mm)\nturn = hinge(disc, on: servo)\n${more}${walls}`;
    const loose = await buildProgram(engine, program());
    expect(loose.report.ok).toBe(true);
    expect(codes(loose)).toEqual(['MOTOR_LOOSE']);
    expect(loose.report.diagnostics[0]!.message).toMatch(/nothing holds the motor 'servo'.*in place of 'disc'/);
    for (const more of ['held = attach(servo, to: base)\n', 'bolts = screw("M2", length: 6 mm, at: [(19.5, 0, 42.5), (-8.5, 0, 42.5)])\n']) {
      const b = await buildProgram(engine, program(more));
      expect(b.report.ok, more).toBe(true);
      expect(codes(b), more).not.toContain('MOTOR_LOOSE');
    }
    // A plate above it that goes along with what it turns does not hold it, and one that stands does.
    const over = (joint: string): string => program('', `floor_plane = plane(XY, offset: 4 mm)\nwell_s = sketch(on: floor_plane) {\n r = rect(center: (5.5, 0), size: (60, 40))\n i = rect(center: (5.5, 0), size: (40, 13))\n}\nwell = extrude(well_s, distance: 36 mm)\ntop_plane = plane(XY, offset: 51.5 mm)\ntop_s = sketch(on: top_plane) { r = rect(center: (0, 0), size: (60, 40)) }\nlid = extrude(top_s, distance: 3 mm)\n${joint}`);
    expect(codes(await buildProgram(engine, over('go = attach(lid, to: disc)\n')))).toContain('MOTOR_LOOSE');
    // A closed box round it, with a hole for the shaft.
    const shut = await buildProgram(engine, program('', 'floor_plane = plane(XY, offset: 4 mm)\ncase_s = sketch(on: floor_plane) { r = rect(center: (5.5, 0), size: (60, 40)) }\ncase = extrude(case_s, distance: 42.5 mm)\nroom_plane = plane(XY, offset: 8 mm)\nroom_s = sketch(on: room_plane) { r = rect(center: (5.5, 0), size: (50, 30)) }\nroom = extrude(room_s, distance: 36 mm, cut: case)\nway_plane = plane(XY, offset: 43 mm)\nway_s = sketch(on: way_plane) { c = circle(center: (0, 0), diameter: 13 mm) }\nway = extrude(way_s, distance: 5 mm, cut: case)\n'));
    expect(shut.report.ok).toBe(true);
    // The box is one piece, so the motor cannot be put in. That is all there is to say.
    expect(codes(shut)).toEqual(['NO_WAY_IN']);
  });

  it('a board that hangs in the air is named, and a lid drawn above its box is not', async () => {
    const board = (z: number, more = ''): string => `model("A")\n${box('base', 0, 0, 0, [80, 80, 4])}pico = part("raspberry-pi-pico", at: (0, 0, ${z}), facing: +Z)\n${more}`;
    const air = await buildProgram(engine, board(8));
    expect(air.report.ok).toBe(true);
    expect(codes(air)).toEqual(['IN_THE_AIR']);
    expect(air.report.diagnostics[0]!.message).toMatch(/'pico' hangs in the air/);
    // On the base itself, or on posts.
    const lies = await buildProgram(engine, board(4));
    expect(lies.report.ok).toBe(true);
    expect(codes(lies)).not.toContain('IN_THE_AIR');
    const posts = await buildProgram(engine, board(8, 'post_s = sketch(on: base.top) { p = grid(circle(diameter: 5 mm), center: (0, 0), count: (2, 2), spacing: (11.4 mm, 47 mm)) }\nposts = extrude(post_s, distance: 4 mm, join: base)\n'));
    expect(posts.report.ok).toBe(true);
    expect(codes(posts)).not.toContain('IN_THE_AIR');
    const above = await buildProgram(engine, `model("A")\n${box('base', 0, 0, 0, [80, 80, 4])}${box('lid', 0, 0, 20, [80, 80, 4])}`);
    expect(above.report.ok).toBe(true);
    expect(codes(above)).not.toContain('IN_THE_AIR');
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
