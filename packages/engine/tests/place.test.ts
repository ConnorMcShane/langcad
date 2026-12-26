// Parts placed by how they fit (ADR-024), on the real kernel.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildProgram, CadWorkbench, formatReport } from '../src/index';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

const near = (a: readonly number[], b: readonly number[]): void => a.forEach((x, i) => expect(x).toBeCloseTo(b[i]!, 4));

const TWO = `model("T")
base_sketch = sketch(on: XY) {
  outline = rect(center: (0, 0), size: (40, 40))
  hole = circle(center: (10, 5), diameter: 8 mm)
}
base = extrude(base_sketch, distance: 10 mm)
peg_sketch = sketch(on: XY) { round = circle(center: (70, 0), diameter: 8 mm - sliding) }
peg = extrude(peg_sketch, distance: 25 mm)
bar_sketch = sketch(on: XY) { outline = rect(center: (100, 3), size: (30, 6)) }
bar = extrude(bar_sketch, distance: 4 mm)
`;
async function boxes(more: string): Promise<{ box: (id: string) => readonly number[]; codes: readonly string[]; text: string }> {
  const b = await buildProgram(engine, TWO + more);
  return {
    box: (id) => { const f = b.report.bodies.find((x) => x.id === id)!; return [...f.min, ...f.max]; },
    codes: b.report.diagnostics.map((d) => d.code),
    text: b.report.diagnostics.map((d) => d.message).join(' '),
  };
}

it('a face goes against a face: the part turns to look at it, and stays level where nothing is said', async () => {
  const { box, codes } = await boxes('p = place(bar, face: bar.bottom, on: base.top, gap: 2 mm)\n');
  expect(codes).toEqual([]);
  near(box('bar'), [85, 0, 12, 115, 6, 16]);
  // Its top on the top: half a turn, about its own middle.
  near((await boxes('p = place(bar, face: bar.top, on: base.top)\n')).box('bar'), [85, 0, 10, 115, 6, 14]);
  // Against a wall: thin from left to right now.
  const wall = (await boxes('p = place(bar, face: bar.bottom, on: base.right)\n')).box('bar');
  expect(wall[0]).toBeCloseTo(20, 4);
  expect(wall[3]).toBeCloseTo(24, 4);
});

it('an axis goes to an axis, alone or with a face, and a turn is about it', async () => {
  near((await boxes('p = place(peg, axis: peg.side(round), around: base.side(hole))\n')).box('peg'), [6.15, 1.15, 0, 13.85, 8.85, 25]);
  near((await boxes('p = place(peg, face: peg.bottom, on: XY, gap: -5 mm, axis: peg.side(round), around: base.side(hole))\n')).box('peg'), [6.15, 1.15, -5, 13.85, 8.85, 20]);
  near((await boxes('p = place(bar, face: bar.bottom, on: base.top, turn: 90 deg)\n')).box('bar'), [97, -12, 10, 103, 18, 14]);
});

it('two lines add up: a second face does not undo the first', async () => {
  const { box } = await boxes('p = place(bar, face: bar.bottom, on: base.top)\nq = place(bar, face: bar.left, on: base.right)\n');
  near(box('bar'), [20, 0, 10, 50, 6, 14]);
});

it('what cannot be right is said in words', async () => {
  expect((await boxes('p = place(peg, face: peg.side(round), on: base.top)\n')).text).toMatch(/not flat/);
  expect((await boxes('p = place(peg, face: base.top, on: peg.top)\n')).codes).toEqual(['WRONG_BODY']);
  expect((await boxes('p = place(peg, face: peg.top)\n')).codes).toEqual(['MISSING_SETTING']);
  expect((await boxes('p = place(peg)\n')).codes).toEqual(['MISSING_SETTING']);
  expect((await boxes('p = place(peg, face: peg.top, on: base.right, axis: peg.side(round), around: base.side(hole))\n')).text).toMatch(/do not run the same way/);
  expect((await boxes('p = place(peg, axis: peg.side(round), around: base.side(hole))\nd = gears(base, peg)\n')).codes).toEqual(['NOT_A_GEAR']);
});

it('parts that should be apart, and an assembly where nothing moves, are pointed out', async () => {
  const b = await buildProgram(engine, `${TWO}pair_sketch = sketch(on: XY) {
  a = circle(center: (0, 60), diameter: 10)
  b = circle(center: (30, 60), diameter: 10)
}
pair = extrude(pair_sketch, distance: 4 mm)
`);
  const text = formatReport('', b.report);
  expect(text).toMatch(/'pair' is 2 separate pieces.*copy: true/);
  expect(text).toMatch(/MOVING PARTS\n- none/);
  const said = async (more: string): Promise<string> => {
    const bench = new CadWorkbench({ source: () => '', build: (source) => buildProgram(engine, source) });
    return (await bench.run('write_model', { program: TWO + more }, false)).content.map((c) => ('text' in c ? c.text : '')).join('');
  };
  expect(await said('')).toContain('Nothing moves in this program yet');
  expect(await said('turn = hinge(peg, axis: peg.side(round))\n')).not.toContain('Nothing moves in this program yet');
});

it('a block drawn on a plane at a height has a front and a back, and a drawer can slide out to the front', async () => {
  const b = await buildProgram(engine, `model("A")
up = plane(XY, offset: 8 mm)
s = sketch(on: up) { outline = rect(center: (0, 0), size: (40, 20)) }
block = extrude(s, distance: 10 mm)
t = sketch(on: XY) { outline = rect(center: (100, 0), size: (10, 10)) }
tray = extrude(t, distance: 5 mm)
tray_place = place(tray, face: tray.back, on: block.front, gap: 1 mm)
out = slider(tray, on: block, along: -Y, to: 30 mm)
`);
  expect(b.report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(b.report.bodies.find((x) => x.id === 'tray')!.max[1]).toBeCloseTo(-11, 3);
  expect(b.report.motion!.travels[0]!.ends.find((e) => e.value === 30)!.max[1]).toBeCloseTo(-41, 3);
});

it('a part used many times is one line of the parts list, until one of them is changed', async () => {
  const cart = readFileSync(new URL('../examples/cart.cad', import.meta.url), 'utf8');
  const b = await buildProgram(engine, cart);
  expect(b.report.diagnostics).toEqual([]);
  expect(b.report.parts.map((p) => `${p.count} ${p.name}`)).toEqual(['1 Frame', '2 Axle', '4 Wheel']);
  expect(formatReport(cart, b.report)).toMatch(/MOVING PARTS\n- back_turn/);
  // The faces of a copy have its own name.
  expect(b.report.bodies.find((x) => x.id === 'back_left')!.flat.map((f) => f.name).sort()).toEqual(['back_left.bottom', 'back_left.top']);
  const other = await buildProgram(engine, `${cart}rim = chamfer(edges(back_left.top), distance: 1 mm)\n`);
  expect(other.report.parts.map((p) => p.count)).toEqual([1, 2, 3, 1]);
});

it.each(['small-synth', 'hue-console'])('%s, an example, builds without a warning, on the bed of a small printer', async (name) => {
  const source = readFileSync(new URL(`../examples/${name}.cad`, import.meta.url), 'utf8');
  const b = await buildProgram(engine, source);
  expect(b.report.diagnostics).toEqual([]);
  const box = b.report.bodies.find((x) => x.id === 'case')!;
  for (const axis of [0, 1]) expect(box.max[axis]! - box.min[axis]!).toBeLessThanOrEqual(180);
});

it('robot-arm, an example, builds without a warning, and each motor turns what comes after it', async () => {
  const b = await buildProgram(engine, readFileSync(new URL('../examples/robot-arm.cad', import.meta.url), 'utf8'));
  expect(b.report.diagnostics).toEqual([]);
  expect(b.report.shafts.map((x) => `${x.motor} turns ${x.body}`)).toEqual(['base_motor turns turntable', 'shoulder_servo turns upper_arm', 'elbow_servo turns forearm', 'grip_servo turns left_finger']);
  // From the base up: each part goes on what holds it, and an insert into its part before that part is mounted.
  const at = (id: string): number => b.report.fit.findIndex((x) => x.body === id);
  const inOrder = ['skirt', 'base_motor', 'base_motor_screws', 'turntable', 'shoulder_servo', 'upper_arm', 'fore_inserts', 'forearm', 'grip_servo', 'left_finger', 'right_finger', 'pivot_screw'];
  expect([...inOrder].sort((x, y) => at(x) - at(y))).toEqual(inOrder);
  for (const p of b.report.bodies) for (const axis of [0, 1, 2]) expect(p.max[axis]! - p.min[axis]!).toBeLessThanOrEqual(180);
});

it('copies of a bought part are the first one moved: many cost little more than two, and lie where each would alone', async () => {
  const real = engine.kernel.run.bind(engine.kernel);
  const ops: string[] = [];
  const count = async (source: string) => {
    ops.length = 0;
    engine.kernel.run = (op, ...rest) => { ops.push(op.op); return real(op, ...rest); };
    try {
      return { report: (await buildProgram(engine, `model("C")\n${source}`)).report, made: ops.filter((o) => o === 'extrude' || o === 'revolve').length, joined: ops.filter((o) => o === 'boolean').length };
    } finally {
      engine.kernel.run = real;
    }
  };
  const at = (n: number): string => Array.from({ length: n }, (_, i) => `(${i * 21}, ${i % 2 ? 7 : -3}, ${i * 2})`).join(', ');
  const [one, six] = [await count('a = part("key-switch-mx", turn: 30 deg, facing: -Y, at: (105, 7, 10))'), await count(`b = part("key-switch-mx", turn: 30 deg, facing: -Y, at: [${at(6)}])`)];
  expect(one.made).toBeGreaterThan(3);
  expect(six.made).toBe(one.made);
  expect(six.joined).toBe(one.joined + 5);
  const [a, b] = [one.report.bodies[0]!, six.report.bodies[0]!];
  expect(b.volume!).toBeCloseTo(a.volume! * 6, 3);
  expect(b.solids).toBe(6);
  near([b.max[0], b.max[1], b.max[2]], a.max);
});
