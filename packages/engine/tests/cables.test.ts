// Cables in a built design: their length in the parts list, their place in the order, and what is said when one runs through a part.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assemblyGuide } from '../src/assembly-guide';
import { buildProgram, formatReport, partHints, type Built } from '../src/index';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

const BOXES = `model("A")
base_s = sketch(on: XY) { o = rect(center: (0, 0), size: (120, 60)) }
base = extrude(base_s, distance: 3 mm)
left_s = sketch(on: base.top) { a = rect(center: (-45, 0), size: (20, 20)) }
left = extrude(left_s, distance: 15 mm)
right_s = sketch(on: base.top) { a = rect(center: (45, 0), size: (20, 20)) }
right = extrude(right_s, distance: 15 mm)
`;
const build = (more: string): Promise<Built> => buildProgram(engine, BOXES + more);

describe('a cable', () => {
  it('is one closed solid with the volume of its length, to buy, and goes in last', async () => {
    const b = await build('power = cable(from: (-35, 0, 10), to: (35, 0, 10), via: [(-20, 0, 10), (0, 20, 10), (20, 0, 10)], diameter: 3 mm)');
    expect(b.report.ok).toBe(true);
    expect(b.report.diagnostics).toEqual([]);
    const cable = b.report.bodies.find((x) => x.id === 'power')!;
    expect(cable.solids).toBe(1);
    const line = b.report.parts.find((p) => p.id === 'power')!;
    expect(line.get).toBe('buy');
    const long = Number(/([\d.]+) mm long/.exec(line.name)![1]);
    expect(cable.volume! / (Math.PI * 1.5 ** 2)).toBeGreaterThan(long - 1.01);
    expect(cable.volume! / (Math.PI * 1.5 ** 2)).toBeLessThanOrEqual(long + 0.01);
    expect(b.report.fit.at(-1)).toMatchObject({ body: 'power', bends: true });
    expect(formatReport(BOXES, b.report)).toContain('power: laid in');
  });
  it('that runs through a part is named, with what to do', async () => {
    const b = await build('bad = cable(from: (-35, 0, 10), to: (52, 0, 10), diameter: 2 mm)');
    const [d] = b.report.diagnostics;
    expect(d).toMatchObject({ code: 'PARTS_OVERLAP', severity: 'warning', hint: expect.stringContaining('goes round parts') });
  });
  it('says where a bend has no room', async () => {
    const b = await build('bad = cable(from: (-35, 0, 10), to: (0, 20, 10), via: [(-32, 0, 10)], diameter: 4 mm)');
    expect(b.report.ok).toBe(false);
    expect(b.report.diagnostics[0]!.message).toContain("between 'from' and 'via 1' there is 3 mm");
  });
  it('is not hit by a part that moves', async () => {
    const b = await build('wire = cable(from: (0, -20, 4), to: (0, -20, 50), diameter: 2 mm)\nslide = slider(left, on: base, along: X, to: 60 mm)\nw2 = cable(from: (0, 0, 4), to: (0, 0, 50), diameter: 2 mm)');
    expect(b.report.diagnostics.filter((d) => d.code === 'PARTS_COLLIDE').every((d) => !/wire|w2/.test(d.message))).toBe(true);
  });
});

describe('a clamp over a cable', () => {
  // The clamp is larger than the boxes, so without the cable it goes on first.
  const CLAMP = (saddle: string) => `wire = cable(from: (-35, 0, 8), to: (35, 0, 8), via: [(-25, 0, 8), (-15, 0, 4.5), (15, 0, 4.5), (25, 0, 8)], diameter: 3 mm, bend: 6 mm)
clamp_s = sketch(on: base.top) { o = rect(center: (0, 0), size: (28, 50)) }
clamp = extrude(clamp_s, distance: 6 mm)
groove_s = sketch(on: YZ) { ${saddle} }
groove = extrude(groove_s, distance: 40 mm, symmetric: true, cut: clamp)
hole_s = sketch(on: clamp.top) { a = point((0, 8)) }
hole = hole(hole_s, diameter: 3.4 mm, through: true, body: clamp)
hole_low = hole(hole_s, diameter: 2.5 mm, through: true, body: base)
bolt = screw("M3", length: 8 mm, at: (0, 8, 9))
`;
  const order = async (saddle: string): Promise<string[]> => {
    const b = await build(CLAMP(saddle));
    expect(b.report.ok, JSON.stringify(b.report.diagnostics)).toBe(true);
    expect(b.report.fit.some((s) => s.stuck)).toBe(false);
    return b.report.fit.map((s) => s.body);
  };
  it('goes on when the cable lies under it, and its screw after it', async () => {
    const fit = await order('o = rect(center: (0, 4.7), size: (3.6, 3.6))');
    expect(fit.indexOf('wire')).toBeLessThan(fit.indexOf('clamp'));
    expect(fit.indexOf('clamp')).toBeLessThan(fit.indexOf('bolt'));
    expect(fit.indexOf('wire')).toBeGreaterThan(Math.max(fit.indexOf('left'), fit.indexOf('right')));
  });
  it('stays where it is when the cable can still be laid in from the side', async () => {
    const fit = await order('o = rect(center: (0, 8), size: (3.6, 10))');
    expect(fit.indexOf('wire')).toBeGreaterThan(fit.indexOf('clamp'));
  });
});

describe('room for a cable', () => {
  const WIRE = 'power = cable(from: (-60, -20, 2), to: (0, 30, 9), via: [(-10, -20, 2), (0, 0, 2), (0, 14, 2), (0, 20, 9)], diameter: 2 mm, bend: 5 mm)\n';
  const base = async (more: string) => {
    const b = await build(WIRE + more);
    return { b, facts: b.report.bodies.find((x) => x.id === 'base')!, codes: b.report.diagnostics.map((d) => d.code) };
  };
  it('a groove takes the cable, open above also where it climbs', async () => {
    expect((await base('')).codes).toEqual(['PARTS_OVERLAP']);
    const round = await base('room = channel(base, cable: power)');
    const open = await base('room = channel(base, cable: power, open: Z)');
    expect(round.codes).toEqual([]);
    expect(open.codes).toEqual([]);
    expect(open.facts.solids).toBe(1);
    expect(open.facts.volume!).toBeLessThan(round.facts.volume!);
  });
  it('leaves the play that is asked for, and refuses one that is wider than the bend', async () => {
    const [small, wide] = [await base('room = channel(base, cable: power, play: 0.1 mm)'), await base('room = channel(base, cable: power, play: 0.8 mm)')];
    expect(wide.facts.volume!).toBeLessThan(small.facts.volume!);
    const { b } = await base('room = channel(base, cable: power, play: 4 mm)');
    expect(b.report.diagnostics[0]!.message).toContain('would run into itself');
  });
  it('says so when the cable passes the part by', async () => {
    const b = await build('far = cable(from: (0, 0, 40), to: (30, 0, 40), diameter: 2 mm)\nroom = channel(base, cable: far)');
    expect(b.report.ok).toBe(false);
    expect(b.report.diagnostics[0]!.message).toContain('removes nothing');
  });
  it('a sharp bend gets a warning', async () => {
    const sharp = (bend: string) => build(`w = cable(from: (0, 0, 10), to: (0, 20, 40), via: [(0, 0, 40)], diameter: 4 mm, bend: ${bend})`);
    expect((await sharp('5 mm')).report.diagnostics.map((d) => d.code)).toEqual(['SHARP_BEND']);
    expect((await sharp('8 mm')).report.diagnostics).toEqual([]);
  });
});

describe('the wiring list', () => {
  // A cover at one side, which goes in after the two boxes.
  const COVER = 'cover_s = sketch(on: right.top) { a = rect(center: (45, 0), size: (8, 8)) }\ncover = extrude(cover_s, distance: 2 mm)\n';
  const wires = 'one = cable(from: (-35, 0, 10), to: (35, 0, 10), diameter: 2 mm, pins: ("Pico <GP5>", "encoder A"))\ntwo = cable(from: (-35, 5, 10), to: (35, 5, 10), diameter: 2 mm)\n';
  it('is in the guide and the report, and the wires go in as soon as their two parts are there', async () => {
    const b = await build(COVER + wires);
    expect(b.report.ok).toBe(true);
    expect(formatReport(BOXES, b.report)).toContain('- one: Pico <GP5> to encoder A');
    const order = b.report.fit.map((s) => s.body);
    const both = Math.max(order.indexOf('left'), order.indexOf('right'));
    expect(order.slice(both + 1, both + 3)).toEqual(['one', 'two']);
    const page = await assemblyGuide({ title: 'A', bodies: b.meshes, names: new Map(b.report.bodies.map((x) => [x.id, x.name])), hints: partHints(b.compiled.document, b.mechanism, b.result!.paramValues), parts: b.report.parts, drives: [] });
    const list = page.slice(page.indexOf('data-list="wiring"'));
    expect(list).toContain('<td>Pico &#60;GP5&#62;</td><td>encoder A</td><td>70 mm</td>');
    expect(list.match(/<tr><td>/g)).toHaveLength(1);
    // Both wires are laid in on one page.
    expect(page.match(/<p>Lay in the <strong>/g)).toHaveLength(1);
  });
});
