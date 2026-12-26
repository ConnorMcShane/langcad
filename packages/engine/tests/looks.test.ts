// Colour, material and weight of the parts of a program.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';
import { buildProgram, coloursOf, drawSheet, formatReport, looksOf } from '../src/index';

const PROGRAM = `model("Box")
base_sketch = sketch(on: XY) {
  outline = rect(center: (0, 0), size: (50, 40))
}
base = extrude(base_sketch, distance: 20 mm)
lid_sketch = sketch(on: base.top) {
  outline = rect(center: (0, 0), size: (50, 40))
}
lid = extrude(lid_sketch, distance: 5 mm)
foot = move(lid, by: (0, 0, -25 mm), copy: true)
pin = washer("M5", at: (0, 0, 25 mm))
`;

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

describe('the look of parts', () => {
  it('gives weights and colours, and a copy has those of its original', async () => {
    const built = await buildProgram(engine, `${PROGRAM}look(base, material: aluminium)\nlook(lid, material: petg, color: orange)\n`);
    const looks = looksOf(built.compiled);
    expect(looks.get('base')).toEqual({ material: 'aluminium', color: '#c3c8ce' });
    expect(looks.get('foot')).toEqual({ material: 'petg', color: '#ea7f2e' });
    expect(looks.get('pin')?.material).toBe('steel');
    const line = (id: string) => built.report.parts.find((p) => p.id === id);
    // 40 cm3 of aluminium, and two plates of 10 cm3 of PETG.
    expect(line('base')?.grams).toBeCloseTo(108, 3);
    expect(line('lid')).toMatchObject({ count: 2, material: 'petg' });
    expect(line('lid')?.grams).toBeCloseTo(25.4, 3);
    expect(built.report.weight?.without).toBe(0);
    expect(formatReport(PROGRAM, built.report)).toMatch(/- make: 1 x Base \(Aluminium, 108 g\)[\s\S]*WEIGHT: 134 g/);
    const colours = coloursOf(built);
    const painted = drawSheet([...built.meshes.values()], { views: ['top'], colours })!;
    const plain = drawSheet([...built.meshes.values()], { views: ['top'] })!;
    expect(painted.rgb).not.toEqual(plain.rgb);
  });

  it('a part that is bought is on the list to buy with its words, with its copies, and not among the parts to make', async () => {
    const source = `${PROGRAM}look(lid, color: orange, bought: "Lid of the old box")\n`;
    const built = await buildProgram(engine, source);
    expect(built.report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const lids = built.report.parts.find((p) => p.name === 'Lid of the old box');
    expect(lids).toMatchObject({ get: 'buy', count: 2 });
    expect(lids!.bodies.map((b) => b.id)).toEqual(['lid', 'foot']);
    expect(built.report.parts.filter((p) => p.get === 'make').map((p) => p.id)).toEqual(['base']);
  });

  it('says how many bodies are not counted, and nothing without a material', async () => {
    const some = await buildProgram(engine, `${PROGRAM}look(base, material: steel)\n`);
    expect(some.report.weight).toMatchObject({ without: 2 });
    const none = await buildProgram(engine, `${PROGRAM}look(base, color: red)\n`);
    expect(none.report.weight).toBeUndefined();
    expect(none.report.parts.every((p) => p.grams === undefined)).toBe(true);
  });
});

it('a long list of remarks starts with parts in each other, and shows every kind before the fifth of one', async () => {
  const built = await buildProgram(engine, PROGRAM);
  const remark = (code: string, i: number) => ({ severity: 'warning' as const, code, message: `${code} number ${i}`, span: { start: 0, end: 5 } });
  const diagnostics = [...Array.from({ length: 9 }, (_, i) => remark('NO_WAY_IN', i)), ...Array.from({ length: 6 }, (_, i) => remark('LOOSE_SKETCH', i)), ...Array.from({ length: 2 }, (_, i) => remark('PARTS_OVERLAP', i))];
  const said = [...formatReport(PROGRAM, { ...built.report, diagnostics }).matchAll(/warning ([A-Z_]+) at/g)].map((m) => m[1]);
  expect(said.slice(0, 10)).toEqual([...Array(2).fill('PARTS_OVERLAP'), ...Array(4).fill('LOOSE_SKETCH'), ...Array(4).fill('NO_WAY_IN')]);
  expect(formatReport(PROGRAM, { ...built.report, diagnostics })).toContain('... and 5 more (5 x NO_WAY_IN). Fix these first.');
});
