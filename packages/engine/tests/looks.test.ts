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

  it('says how many bodies are not counted, and nothing without a material', async () => {
    const some = await buildProgram(engine, `${PROGRAM}look(base, material: steel)\n`);
    expect(some.report.weight).toMatchObject({ without: 2 });
    const none = await buildProgram(engine, `${PROGRAM}look(base, color: red)\n`);
    expect(none.report.weight).toBeUndefined();
    expect(none.report.parts.every((p) => p.grams === undefined)).toBe(true);
  });
});
