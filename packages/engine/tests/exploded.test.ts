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

it('a place given by hand moves the part and what sits on it, in the first picture of the guide too, and not the order', async () => {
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
  expect(c[0]).not.toBe(a[0]);
  expect(c.slice(1)).toEqual(a.slice(1));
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
