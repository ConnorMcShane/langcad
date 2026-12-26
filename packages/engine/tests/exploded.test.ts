// How assemblies come apart, on the real kernel.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { arranged, assemblyGuide, buildProgram, formatReport, partHints, spread } from '../src/index';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

const slab = (name: string, z: number, hole: number): string => `${name}_plane = plane(XY, offset: ${z} mm)
${name}_sketch = sketch(on: ${name}_plane) {
  r = rect(center: (0, 0), size: (${60 - z}, 20))
  h = circle(center: (0, 0), diameter: ${hole})
}
${name} = extrude(${name}_sketch, distance: 6 mm)
`;

it('a bolted stack goes together in the order a person would, and each part is drawn clear of the rest', async () => {
  const b = await buildProgram(engine, `model("A")\n${slab('low', 0, 5.5)}${slab('high', 6, 5.5)}bolt = screw("M5", length: 20, at: (0, 0, 12))\nring = washer("M5", at: (0, 0, 0), facing: -Z)\nlock = nut("M5", at: (0, 0, -1), facing: -Z)\n`);
  expect(b.report.diagnostics).toEqual([]);
  expect(b.report.fit.map((s) => `${s.body} ${s.out ?? ''}`)).toEqual(['low ', 'high Z', 'bolt Z', 'ring -Z', 'lock -Z']);
  const at = (id: string): number => b.report.fit.find((s) => s.body === id)!.offset[2];
  const box = (id: string): readonly [number, number] => { const f = b.report.bodies.find((x) => x.id === id)!; return [f.min[2] + at(id), f.max[2] + at(id)]; };
  const order = ['lock', 'ring', 'low', 'high', 'bolt'].map(box);
  for (let i = 1; i < order.length; i++) expect(order[i]![0]).toBeGreaterThan(order[i - 1]![1]);
  expect(spread(b.report.fit, 0.5).get('high')![11]).toBeCloseTo(at('high') / 2);
});

it('a part that is shut in is reported', async () => {
  const b = await buildProgram(engine, `model("A")
s = sketch(on: XY) { r = rect(center: (0, 0), size: (40, 40)) }
shut = extrude(s, distance: 40 mm)
p = plane(XY, offset: 10 mm)
t = sketch(on: p) { r = rect(center: (0, 0), size: (20, 20)) }
room = extrude(t, distance: 20 mm, cut: shut)
q = plane(XY, offset: 12 mm)
u = sketch(on: q) { r = rect(center: (0, 0), size: (10, 10)) }
prisoner = extrude(u, distance: 10 mm)
`);
  expect(b.report.fit).toMatchObject([{ body: 'shut' }, { body: 'prisoner', stuck: true }]);
  expect(formatReport('', b.report)).toContain('prisoner: CHECK: it cannot slide into its place');
  expect(b.report.diagnostics).toMatchObject([{ code: 'NO_WAY_IN', hint: expect.stringContaining('split a part') }]);
});

it('a wheel behind a cap that is one piece with its axle: the cap is named, along each axis', async () => {
  for (const on of ['XY', 'XZ', 'YZ']) {
    const at = (name: string, offset: number): string => `${name}_p = plane(${on}, offset: ${offset} mm)\n`;
    const program = `model("A")
s = sketch(on: ${on}) { r = rect(center: (0, 0), size: (40, 30)) }
block = extrude(s, distance: 10 mm)
${at('a', 10)}t = sketch(on: a_p) { c = circle(center: (0, 0), diameter: 5 mm) }
axle = extrude(t, distance: 12 mm, join: block)
${at('w', 11)}u = sketch(on: w_p) {
  rim = circle(center: (0, 0), diameter: 24 mm)
  bore = circle(center: (0, 0), diameter: 5 mm + loose)
}
wheel = extrude(u, distance: 10 mm)
${at('c', 22)}v = sketch(on: c_p) { c = circle(center: (0, 0), diameter: 9 mm) }
cap = extrude(v, distance: 2 mm, join: block)
turn = attach(wheel, to: block)
`;
    const b = await buildProgram(engine, program);
    expect(b.report.diagnostics.map((d) => d.code), on).toContain('NO_WAY_IN');
    expect(b.report.diagnostics.find((d) => d.code === 'NO_WAY_IN')!.hint).toContain("'cap' is one piece with 'block'");
    const open = await buildProgram(engine, program.replace('distance: 2 mm, join: block', 'distance: 2 mm'));
    expect(open.report.diagnostics.map((d) => d.code), on).not.toContain('NO_WAY_IN');
  }
});

it('the lid of the hinged box lifts off its base', async () => {
  const lid = await buildProgram(engine, readFileSync(new URL('../examples/hinged-box.cad', import.meta.url), 'utf8'));
  expect(lid.report.fit.map((s) => s.body)).toEqual(['base', 'lid']);
  expect(lid.report.fit[1]!.stuck).toBeUndefined();
});

it('a place given by hand moves the part and what sits on it, in the picture of all parts in the guide too, and not the order', async () => {
  const program = `model("A")\n${slab('low', 0, 5.5)}${slab('high', 6, 5.5)}bolt = screw("M5", length: 20, at: (0, 0, 12))\n`;
  const [plain, moved] = [await buildProgram(engine, program), await buildProgram(engine, `${program}explode(high, by: (50 mm, 0, 90 mm))\n`)];
  expect(moved.report.diagnostics).toEqual([]);
  expect(moved.report.fit).toEqual(plain.report.fit);
  const at = (b: typeof plain, id: string): readonly number[] => arranged(b.report.fit, b.mechanism.byHand).find((s) => s.body === id)!.offset;
  expect(at(moved, 'high')).toEqual([50, 0, 90]);
  expect(at(moved, 'low')).toEqual([0, 0, 0]);
  expect(at(moved, 'bolt').map((x, k) => x - at(plain, 'bolt')[k]!)).toEqual([50, 0, 90 - at(plain, 'high')[2]!]);
  const guide = async (b: typeof plain): Promise<string[]> => [...(await assemblyGuide({ title: 'A', bodies: b.meshes, names: new Map(), hints: partHints(b.compiled.document, b.mechanism, b.result!.paramValues), parts: b.report.parts, drives: [], ...(b.mechanism.byHand ? { byHand: b.mechanism.byHand } : {}) })).matchAll(/data:image\/png;base64,[^"]+/g)].map((x) => x[0]);
  const [a, c] = [await guide(plain), await guide(moved)];
  expect(c).toHaveLength(a.length);
  // The finished thing and the three parts come first, then all parts drawn apart.
  expect(c.flatMap((x, i) => (x === a[i] ? [] : [i]))).toEqual([4]);
});

it('a wheel on a plain stub slides off, and a cap or a screw in the end keeps it on', async () => {
  const program = (on: string, end: string): string => `model("A")
s = sketch(on: ${on}) { r = rect(center: (0, 0), size: (40, 30)) }
block = extrude(s, distance: 10 mm)
a_p = plane(${on}, offset: 10 mm)
t = sketch(on: a_p) { c = circle(center: (0, 0), diameter: 6 mm) }
stub = extrude(t, distance: 12 mm, join: block)
w_p = plane(${on}, offset: 11 mm)
u = sketch(on: w_p) {
  rim = circle(center: (0, 0), diameter: 24 mm)
  bore = circle(center: (0, 0), diameter: 6 mm + loose)
}
wheel = extrude(u, distance: 10 mm)
turn = hinge(wheel, on: block, axis: ${on === 'YZ' ? 'X' : on === 'XZ' ? 'Y' : 'Z'}, at: (0, 0, 0))
${end}`;
  const codes = async (on: string, end = ''): Promise<string[]> => (await buildProgram(engine, program(on, end))).report.diagnostics.map((d) => d.code);
  expect(await codes('YZ')).toEqual(['SLIDES_OFF']);
  expect(await codes('XZ')).toEqual(['SLIDES_OFF']);
  // On an upright pin its weight holds it.
  expect(await codes('XY')).toEqual([]);
  const cap = 'c_p = plane(YZ, offset: 22 mm)\nv = sketch(on: c_p) { c = circle(center: (0, 0), diameter: 10 mm) }\ncap = extrude(v, distance: 2 mm)\nfix = attach(cap, to: block)\n';
  expect(await codes('YZ', cap)).toEqual([]);
}, 60_000);

const LEANING = `model("Desk")
param lean = 30 deg
side = sketch(on: YZ) { r = rect(center: (0, 0), size: (60, 60)) }
case = extrude(side, distance: 80 mm)
back = plane(XY, offset: -20 mm)
low = sketch(on: back) { r = rect(center: (40, 0), size: (60, 40)) }
room = extrude(low, distance: 45 mm, cut: case)
face = plane(XY, offset: 25 mm)
slot = sketch(on: face) { c = circle(center: (40, 0), diameter: 7 mm) }
window = extrude(slot, distance: 10 mm, cut: case)
under = plane(XY, offset: -40 mm)
open = sketch(on: under) { r = rect(center: (40, 0), size: (60, 40)) }
way_in = extrude(open, distance: 30 mm, cut: case)
inner = plane(XY, offset: 15 mm)
b = sketch(on: inner) { r = rect(center: (40, 0), size: (20, 12)) }
knob = extrude(b, distance: 10 mm)
st = sketch(on: knob.top) { c = circle(center: (40, 0), diameter: 6 mm) }
stem = extrude(st, distance: 12 mm, join: knob)
bolt = screw("M3", length: 8 mm, at: (5, 0, 30))
t1 = rotate(case, about: X, angle: lean)
t2 = rotate(knob, about: X, angle: lean)
t3 = rotate(bolt, about: X, angle: lean)
`;

it('a part on a front that leans back goes in square to it, and a screw that was turned with it comes out the way it faces', async () => {
  const b = await buildProgram(engine, LEANING);
  expect(b.report.ok).toBe(true);
  expect(b.report.diagnostics.map((d) => d.code)).not.toContain('NO_WAY_IN');
  const fit = (id: string) => b.report.fit.find((s) => s.body === id)!;
  // Turned by 30 degrees about X: what was up is up and to the front.
  const up = [0, -0.5, Math.sqrt(3) / 2];
  fit('knob').dir!.forEach((x, k) => expect(x).toBeCloseTo(-up[k]!, 5));
  expect(fit('knob').out).toBe('-Z');
  const by = Math.hypot(...fit('knob').offset);
  fit('knob').offset.forEach((x, k) => expect(x / by).toBeCloseTo(-up[k]!, 5));
  expect(formatReport('', b.report)).toContain('knob: goes in towards (0, -0.5, 0.87), at case');
  const hint = partHints(b.compiled.document, b.mechanism, b.result!.paramValues).get('bolt')!;
  hint.dir!.forEach((x, k) => expect(x).toBeCloseTo(up[k]!, 6));
  hint.places![0]!.forEach((x, k) => expect(x).toBeCloseTo([5, -15, 30 * up[2]!][k]!, 6));
});

it('a control behind a front goes in through the open back and then up into its hole, and its knob turns without a warning', async () => {
  const b = await buildProgram(engine, `model("Dial")
side = sketch(on: XZ) { r = rect(center: (0, 0), size: (60, 60)) }
case = extrude(side, distance: 50 mm)
inner = sketch(on: XZ) { r = rect(center: (0, 0), size: (54, 54)) }
room = extrude(inner, distance: 46 mm, cut: case)
roof = plane(XY, offset: 22 mm)
holes = sketch(on: roof) { c = circle(center: (0, -25), diameter: 7.5 mm) }
hole_cut = extrude(holes, distance: 10 mm, cut: case)
pot = part("rotary-encoder-ec11", at: (0, -25, 27), facing: Z)
over = plane(XY, offset: 34 mm)
k = sketch(on: over) { c = circle(center: (0, -25), diameter: 20 mm) }
knob = extrude(k, distance: 17 mm)
ks = sketch(on: over) { c = circle(center: (0, -25), diameter: 7.4 mm) }
bore = extrude(ks, distance: 14 mm, cut: knob)
higher = plane(XY, offset: 38 mm)
flat_s = sketch(on: higher) { r = rect(center: (0, -22), size: (7.4, 2)) }
flat = extrude(flat_s, distance: 10 mm, join: knob)
dial = hinge(knob, on: case, axis: Z, at: (0, -25, 0), from: -150 deg, to: 150 deg)
`);
  expect(b.report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(b.report.diagnostics.map((d) => d.code)).not.toContain('NO_WAY_IN');
  expect(b.report.diagnostics.map((d) => d.code)).not.toContain('PARTS_COLLIDE');
  const pot = b.report.fit.find((s) => s.body === 'pot')!;
  expect(pot.last![2]).toBeGreaterThan(19);
  expect(formatReport('', b.report)).toMatch(/pot: goes in towards -?Y, then [\d.]+ mm towards Z into its place, at case/);
});

it('lets a wheel slide off a motor shaft with flats, which is drawn round and is one piece with the gearbox', async () => {
  // Several sizes of flat, for the check looks along lines, and one of them may just miss a mistake.
  for (const half of [1.95, 1.98, 2.02]) {
    const b = await buildProgram(engine, `model("A")
drive = motor("TT", at: (43.5, 13, 61.365), facing: X)
hub_p = plane(YZ, offset: 46.8 mm)
hub_s = sketch(on: hub_p) { rim = circle(center: (13, 61.365), diameter: 35.6 mm) }
wheel = extrude(hub_s, distance: 14 mm)
flat_s = sketch(on: hub_p) {
  flats = path((${13 - half}, ${61.365 - half}), (${13 + half}, ${61.365 - half}), arc(to: (${13 + half}, ${61.365 + half}), center: (13, 61.365)), (${13 - half}, ${61.365 + half}), arc(to: (${13 - half}, ${61.365 - half}), center: (13, 61.365)))
}
shaft_hole = extrude(flat_s, distance: 7 mm, cut: wheel)
wheel_fit = attach(wheel, to: drive)
`);
    expect(b.report.diagnostics.filter((d) => d.code === 'NO_WAY_IN'), String(half)).toEqual([]);
    expect(b.report.fit).toMatchObject([{ body: 'drive' }, { body: 'wheel', out: 'X' }]);
  }
}, 60_000);

it('starts with the part a motor stands in, and a part goes on after the one that holds it', async () => {
  const b = await buildProgram(engine, `model("M")
foot_s = sketch(on: XY) { o = rect(center: (0, 0), size: (60, 60)) }
foot = extrude(foot_s, distance: 4 mm)
base_motor = motor("NEMA17", at: (0, 0, 42), length: 38 mm)
table_plane = plane(XY, offset: 50 mm)
table_s = sketch(on: table_plane) {
  o = circle(center: (0, 0), diameter: 90 mm)
  h = circle(center: (0, 0), diameter: 5 mm + tight)
}
table = extrude(table_s, distance: 20 mm)
post_plane = plane(XY, offset: 70 mm)
post_s = sketch(on: post_plane) { o = rect(center: (30, 0), size: (8, 8)) }
post = extrude(post_s, distance: 40 mm)
cap_plane = plane(XY, offset: 110 mm)
cap_s = sketch(on: cap_plane) { o = rect(center: (30, 0), size: (20, 20)) }
cap = extrude(cap_s, distance: 30 mm)
turn = hinge(table, on: base_motor)
post_on = attach(post, to: table)
cap_on = attach(cap, to: post)
`);
  expect(b.report.ok).toBe(true);
  expect(b.report.fit.map((s) => s.body)).toEqual(['foot', 'base_motor', 'table', 'post', 'cap']);
});
