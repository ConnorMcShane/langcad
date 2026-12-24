// Screws, nuts, washers and bearings on the real kernel: their sizes, their places, the parts list, and how the checks treat them.
import { BALL_BEARINGS, METRIC_SETS, MOTORS } from '@cad/document';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProgram, formatReport, RECIPES, type Built } from '../src/index';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

const codes = (b: Built): string[] => b.report.diagnostics.map((d) => d.code);
const box = (b: Built, id: string): number[][] => {
  const f = b.report.bodies.find((x) => x.id === id)!;
  return [f.min, f.max].map((p) => p.map((x) => Number(x.toFixed(2)) + 0));
};

describe('standard parts', () => {
  it.each(Object.keys(METRIC_SETS))('%s: screw, nut and washer have the size of their table', async (size) => {
    const s = METRIC_SETS[size]!;
    const b = await buildProgram(engine, `model("A")
cap = screw("${size}", length: 30 mm, at: (0, 0, 0))
hexed = screw("${size}", length: 30 mm, head: hex, at: (50, 0, 0))
flush = screw("${size}", length: 30 mm, head: countersunk, at: (100, 0, 0))
nuts = nut("${size}", at: (150, 0, 0))
flat = washer("${size}", at: (200, 0, 0))
`);
    expect(codes(b)).toEqual([]);
    expect(b.report.bodies.every((x) => x.solids === 1)).toBe(true);
    const size3 = (id: string): number[] => { const [lo, hi] = box(b, id); return hi!.map((x, k) => Number((x - lo![k]!).toFixed(2))); };
    expect(size3('cap')).toEqual([s.socket.across, s.socket.across, 30 + s.socket.high]);
    expect(size3('hexed').slice(1)).toEqual([s.hex.across, 30 + s.hex.high]);
    expect(size3('flush')).toEqual([s.countersunk.across, s.countersunk.across, 30]);
    expect(size3('nuts').slice(1)).toEqual([s.nut.across, s.nut.high]);
    expect(size3('flat')).toEqual([s.washer.across, s.washer.across, s.washer.high]);
  });

  it('every bearing has its size', async () => {
    const all = Object.entries(BALL_BEARINGS);
    const b = await buildProgram(engine, `model("A")\n${all.map(([k], i) => `b${i} = bearing("${k}", at: (${i * 50}, 0, 0))`).join('\n')}\n`);
    expect(codes(b)).toEqual([]);
    all.forEach(([, s], i) => expect(box(b, `b${i}`)).toEqual([[i * 50 - s.outside / 2, -s.outside / 2, 0], [i * 50 + s.outside / 2, s.outside / 2, s.width]]));
  });

  it('stands out of its face the way it faces', async () => {
    const b = await buildProgram(engine, 'model("A")\n' + ['X', '-X', 'Y', '-Y', 'Z', '-Z'].map((f, i) => `s${i} = screw(M5, length: 20, at: (${i * 60}, 0, 0), facing: ${f})\n`).join(''));
    expect(codes(b)).toEqual([]);
    const reach = [0, 1, 2, 3, 4, 5].map((i) => { const k = Math.floor(i / 2); const [lo, hi] = box(b, `s${i}`); return [lo![k]! - (k === 0 ? i * 60 : 0), hi![k]! - (k === 0 ? i * 60 : 0)]; });
    expect(reach).toEqual([[-20, 5], [-5, 20], [-20, 5], [-5, 20], [-20, 5], [-5, 20]]);
  });

  const plates = (hole: string, more = ''): string => `model("A")
param t = 6 mm
low_sketch = sketch(on: XY) { r = rect(center: (0, 0), size: (60, 20)) }
low = extrude(low_sketch, distance: t)
high_plane = plane(XY, offset: t)
high_sketch = sketch(on: high_plane) { r = rect(center: (0, 0), size: (60, 20)) }
high = extrude(high_sketch, distance: t)
spots = sketch(on: XY) {
  a = point((-20, 0))
  b = point((20, 0))
}
${hole}
bolts = screw("M5", length: 2 * t + 6 mm, at: [(-20, 0, 2 * t), (20, 0, 2 * t)])
nuts = nut("M5", at: [(-20, 0, 0), (20, 0, 0)], facing: -Z)
${more}`;

  it('two bolted plates: no overlap, and a list of what to make and buy', async () => {
    const b = await buildProgram(engine, plates('low_holes = hole(spots, diameter: 5.5 mm, through: true, body: low)\nhigh_holes = hole(spots, diameter: 5.5 mm, through: true, body: high)', 'more = nut("M5", at: (100, 0, 0))\n'));
    expect(b.report.ok).toBe(true);
    expect(codes(b)).toEqual([]);
    expect(b.report.parts.map((p) => `${p.get} ${p.count} ${p.name}`)).toEqual(['make 1 Low', 'make 1 High', 'buy 2 M5 x 18 socket head screw, ISO 4762', 'buy 3 M5 nut, ISO 4032']);
    expect(formatReport('', b.report)).toContain('- buy: 2 x M5 x 18 socket head screw, ISO 4762');
    // Two screws in one body are two solids, and that is no fault of the printed parts.
    expect(b.report.print).toMatchObject([{ name: 'solid', ok: true }]);
  });

  it('a screw may bite into a hole of its thread, and is reported in solid material', async () => {
    const tapped = await buildProgram(engine, plates('low_holes = hole(spots, diameter: 4.2 mm, through: true, body: low)\nhigh_holes = hole(spots, diameter: 5.5 mm, through: true, body: high)'));
    expect(codes(tapped)).toEqual([]);
    const solid = await buildProgram(engine, plates('low_holes = hole(spots, diameter: 5.5 mm, through: true, body: low)'));
    expect(solid.report.diagnostics).toMatchObject([{ code: 'PARTS_OVERLAP', hint: expect.stringContaining('cut one of 5.5 mm') }]);
  });

  it('every motor is one solid of its size, and turns with turn:', async () => {
    const b = await buildProgram(engine, `model("A")\n${Object.keys(MOTORS).map((k, i) => `m${i} = motor("${k}", at: (${i * 100}, 0, 0))`).join('\n')}\nlong = motor("NEMA17", length: 48 mm, at: (0, 100, 0), facing: X)\nturned = motor("SG90", at: (100, 100, 0), turn: 90 deg)\n`);
    expect(codes(b)).toEqual([]);
    expect(b.report.bodies.every((x) => x.solids === 1)).toBe(true);
    expect(box(b, 'm0')).toEqual([[-21.15, -21.15, -38], [21.15, 21.15, 24]]);
    expect(box(b, 'm1')).toEqual([[71.8, -28.2, -56], [128.2, 28.2, 21]]);
    expect(box(b, 'm2')).toEqual([[179, -25, -19], [221, 6, 10]]);
    expect(box(b, 'm3')).toEqual([[289.5, -6.2, -15.6], [321.5, 6.2, 11.1]]);
    expect(box(b, 'long')).toEqual([[-48, 78.85, -21.15], [24, 121.15, 21.15]]);
    expect(box(b, 'turned')).toEqual([[93.8, 89.5, -15.6], [106.2, 121.5, 11.1]]);
  });

  it('a motor on its plate: it fits, its wheel turns, and what is forgotten is said', async () => {
    const good = RECIPES.find((r) => r.name === 'motor-mount')!.program;
    const b = await buildProgram(engine, good);
    expect(codes(b)).toEqual([]);
    expect(b.report.fit.some((s) => s.stuck)).toBe(false);
    // The report leaves out the faces of what is bought.
    expect(formatReport(good, b.report)).toContain('plate.top looks');
    expect(formatReport(good, b.report)).not.toContain('bolts.side(');
    expect(b.report.parts.map((p) => `${p.get} ${p.count} ${p.name}`)).toContain('buy 1 NEMA 17 stepper motor, 38 mm long');
    const mute = await buildProgram(engine, good.replace(/\nturn = .*/, ''));
    expect(mute.report.diagnostics).toMatchObject([{ code: 'NO_JOINT', hint: expect.stringContaining('wheel_turn = hinge(wheel, on: drive, axis: Z') }]);
    expect(formatReport('', mute.report)).toContain('CHECK: drive turns nothing');
    // The line it gives has to stand below the motor.
    const line = good.match(/drive = motor.*\n/)![0];
    const late = await buildProgram(engine, `${good.replace(/\nturn = .*/, '').replace(line, '').replace(/^\s*$/gm, '')}\n${line}`);
    expect(late.report.diagnostics).toMatchObject([{ code: 'NO_JOINT', hint: expect.stringContaining("add below 'drive': wheel_turn") }]);
    // The wheel of the example is pressed on, and the end of the shaft is told.
    expect(b.report.shafts).toMatchObject([{ body: 'wheel', motor: 'drive' }]);
    const loose = await buildProgram(engine, 'model("A")\nm = motor("NEMA17", at: (0, 0, 0), facing: -Y)\np = plane(XZ, offset: 5 mm)\ns = sketch(on: p) {\n  rim = circle(center: (0, 0), diameter: 60 mm)\n  bore = circle(center: (0, 0), diameter: 5 mm + loose)\n}\ndisc = extrude(s, distance: 12 mm)\nturn = hinge(disc, on: m, axis: Y, at: (0, -10, 0))\n');
    expect(loose.report.diagnostics).toMatchObject([{ code: 'LOOSE_ON_SHAFT', hint: expect.stringContaining('+ tight') }]);
    expect(formatReport('', loose.report)).toContain('STANDS 7 mm OUT');
    const long = await buildProgram(engine, good.replace('plate_t + 4 mm,', 'plate_t + 10 mm,'));
    expect(long.report.diagnostics).toMatchObject([{ code: 'PARTS_OVERLAP', hint: expect.stringContaining('4.5 mm deep') }]);
    const shut = await buildProgram(engine, good.replace('22 mm + sliding', '8 mm'));
    expect(shut.report.diagnostics).toMatchObject([{ code: 'PARTS_OVERLAP', hint: expect.stringContaining('pilot 22 x 2') }]);
  });
});
