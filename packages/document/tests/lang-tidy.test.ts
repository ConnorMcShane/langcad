// The cleaning step: what can mean one thing is put right and told, and everything else is left to the writer.
import { describe, expect, it } from 'vitest';
import { compileProgram, evaluateSource, type Feature, reconcile, tidyProgram } from '@cad/language';
import { settleRules } from '../src/regen/rules';

const PLATE = 'model("A")\nparam width = 40 mm\nbase = sketch(on: XY) {\n  outline = rect(center: (0, 0), size: (width, 20))\n}\nplate = extrude(base, distance: 6 mm)\n';
const errors = (s: string) => compileProgram(s).diagnostics.filter((d) => d.severity === 'error');

describe('the cleaning step', () => {
  it.each([
    ['a step without a name', 'fillet(edges(plate, parallel: Z), radius: 2 mm)', 'fillet_1 = fillet(edges(plate, parallel: Z), radius: 2 mm)'],
    ['edges with two faces', 'soft = fillet(edges(plate.top, plate.side(outline_right)), radius: 2 mm)', 'soft = fillet(edge(plate.top, plate.side(outline_right)), radius: 2 mm)'],
    ['a setting given twice', 'soft = fillet(edges(plate, parallel: Z), radius: 2 mm, radius: 2 mm)', 'soft = fillet(edges(plate, parallel: Z), radius: 2 mm)'],
    ['a setting one letter off', 'soft = fillet(edges(plate, parallel: Z), raduis: 2 mm)', 'soft = fillet(edges(plate, parallel: Z), radius: 2 mm)'],
    ['a step one letter off', 'soft = fillet(edges(plates, parallel: Z), radius: 2 mm)', 'soft = fillet(edges(plate, parallel: Z), radius: 2 mm)'],
    ['a distance beside through', 's = sketch(on: plate.top) { c = circle(center: (0, 0), diameter: 5) }\ncut = extrude(s, distance: 6 mm, through: true, cut: plate)', 's = sketch(on: plate.top) { c = circle(center: (0, 0), diameter: 5) }\ncut = extrude(s, through: true, cut: plate)'],
    ['a sketch inside an extrude', 'peg = extrude(sketch(on: plate.top) {\n  c = circle(center: (0, 0), diameter: 5 mm)\n}, distance: 3 mm, join: plate)', 'peg_sketch = sketch(on: plate.top) {\n  c = circle(center: (0, 0), diameter: 5 mm)\n}\npeg = extrude(peg_sketch, distance: 3 mm, join: plate)'],
    ['a hole on drawn circles', 's = sketch(on: plate.top) { c = circle(center: (0, 0), diameter: 5 mm) }\ndrill = hole(s, through: true)', 's = sketch(on: plate.top) { c = circle(center: (0, 0), diameter: 5 mm) }\ndrill = hole(s, through: true, diameter: 5 mm)'],
    ['a copy with a place of its own', 's = sketch(on: plate.top) { c = ring(circle(center: (0, 7), diameter: 2), center: (0, 0), diameter: 10, count: 4) }', 's = sketch(on: plate.top) { c = ring(circle(diameter: 2), center: (0, 0), diameter: 10, count: 4) }'],
    ['a colon before the braces of a sketch', 's = sketch(on: XY): {\n  c = circle(center: (0, 0), diameter: 5)\n}', 's = sketch(on: XY) {\n  c = circle(center: (0, 0), diameter: 5)\n}'],
    ['a colon and indented shapes', 's = sketch(on: XY):  # a pin\n  c = circle(center: (0, 0), diameter: 5)\n\n  d = circle(center: (9, 0), diameter: 5)\npin = extrude(s, distance: 9 mm, join: plate)', 's = sketch(on: XY) {  # a pin\n  c = circle(center: (0, 0), diameter: 5)\n\n  d = circle(center: (9, 0), diameter: 5)\n}\npin = extrude(s, distance: 9 mm, join: plate)'],
    ['indented shapes without braces', 's = sketch(on: XY)\n  c = circle(center: (0, 0), diameter: 5)', 's = sketch(on: XY) {\n  c = circle(center: (0, 0), diameter: 5)\n}'],
    ['a brace that is never closed', 's = sketch(on: XY) {\n  c = circle(center: (0, 0), diameter: 5)\npin = extrude(s, distance: 9 mm, join: plate)', 's = sketch(on: XY) {\n  c = circle(center: (0, 0), diameter: 5)\n}\npin = extrude(s, distance: 9 mm, join: plate)'],
    ['a comma between shapes on one line', 's = sketch(on: XY) { c = circle(center: (0, 0), diameter: 5), d = circle(center: (9, 0), diameter: 5) }', 's = sketch(on: XY) { c = circle(center: (0, 0), diameter: 5); d = circle(center: (9, 0), diameter: 5) }'],
    ['a comma at the end of a line', 's = sketch(on: XY) {\n  c = circle(center: (0, 0), diameter: 5),\n}', 's = sketch(on: XY) {\n  c = circle(center: (0, 0), diameter: 5)\n}'],
    ['a word of another language before a name', 'let s = sketch(on: XY) { c = circle(center: (0, 0), diameter: 5) }', 's = sketch(on: XY) { c = circle(center: (0, 0), diameter: 5) }'],
    ['a step written as a method', 'pin = base.extrude(distance: 9 mm)', 'pin = extrude(base, distance: 9 mm)'],
  ])('puts right: %s', (_what, wrong, right) => {
    expect(errors(PLATE + wrong)).not.toEqual([]);
    const t = tidyProgram(PLATE + wrong);
    expect(t.source).toBe(PLATE + right);
    expect(errors(t.source)).toEqual([]);
    expect(t.says).toHaveLength(1);
  });

  it('a param with the name of a function gets another name, and the function stays', () => {
    const t = tidyProgram('model("A")\nparam floor = 3 mm # the floor\nparam n = floor(2.5)\ns = sketch(on: XY) { r = rect(center: (0, 0), size: (10, 10)) }\np = extrude(s, distance: 2 * floor)\n');
    expect(t.source).toContain('param floor_size = 3 mm # the floor\nparam n = floor(2.5)');
    expect(t.source).toContain('distance: 2 * floor_size');
    expect(errors(t.source)).toEqual([]);
  });

  it.each([
    ['two sizes for one setting', 'soft = fillet(edges(plate, parallel: Z), radius: 2 mm, radius: 3 mm)'],
    ['a side that is not named', 'soft = fillet(edge(plate.top, plate.side(outline)), radius: 2 mm)'],
    ['another number in a name', 'plate_1 = extrude(base, distance: 2 mm)\nplate_2 = extrude(base, distance: 3 mm)\nsoft = fillet(edges(plate_3, parallel: Z), radius: 1 mm)'],
    ['circles of two sizes', 's = sketch(on: plate.top) {\n a = circle(center: (0, 0), diameter: 5)\n b = circle(center: (9, 0), diameter: 3)\n}\ndrill = hole(s, through: true)'],
    ['shapes on the line of a colon', 's = sketch(on: XY): c = circle(center: (0, 0), diameter: 5)'],
    ['a sketch with no shapes', 's = sketch(on: XY)\npin = extrude(s, distance: 9 mm)'],
    ['a brace that is never closed, and nothing indented', 's = sketch(on: XY) {\nc = circle(center: (0, 0), diameter: 5)\npin = extrude(s, distance: 9 mm)'],
    ['an arc with a wrong center', 's = sketch(on: XZ) { o = path((0, 0), (10, 0), arc(to: (0, 9), center: (0, 2))) }'],
  ])('does not guess: %s', (_what, wrong) => {
    const t = tidyProgram(PLATE + wrong);
    expect(t.source).toBe(PLATE + wrong);
    expect(errors(t.source)).not.toEqual([]);
  });

  it('leaves a right program as it is', () => {
    expect(tidyProgram(PLATE)).toEqual({ source: PLATE, renamed: [], says: [] });
  });
});

describe('a rule with a param in it', () => {
  const SOFT = `${PLATE}soft = fillet(edges(plate, parallel: Z, near: (width / 2, 10, 3)), radius: 2 mm)\n`;
  const rule = (f: Feature | undefined) => (f?.kind === 'fillet' ? (f.edges[0]!.query as { near?: readonly number[]; nearBy?: unknown }) : undefined);
  it('keeps the formula, and follows the param', () => {
    const c = compileProgram(SOFT);
    expect(c.diagnostics).toEqual([]);
    const soft = c.document.features.find((f) => f.id === 'soft');
    expect(rule(soft)!.near).toEqual([20, 10, 3]);
    const env = new Map([['width', evaluateSource('60 mm', new Map())]]);
    expect(rule(settleRules(soft, env))!.near).toEqual([30, 10, 3]);
    // A param that is not there leaves the last place.
    expect(rule(settleRules(soft, new Map()))!.near).toEqual([20, 10, 3]);
  });
  it('is written back as it was, also when the app changes the param', () => {
    const { document: doc } = compileProgram(SOFT);
    const next = { ...doc, parameters: doc.parameters.map((p) => (p.name === 'width' ? { ...p, expr: '60 mm' } : p)) };
    expect(reconcile(SOFT, next)).toBe(SOFT.replace('width = 40 mm', 'width = 60 mm'));
    const printed = compileProgram(reconcile('', doc));
    expect(printed.diagnostics).toEqual([]);
    expect(rule(printed.document.features.find((f) => f.id === 'soft'))!.near).toEqual([20, 10, 3]);
    expect(rule(printed.document.features.find((f) => f.id === 'soft'))!.nearBy).toBeDefined();
  });
  it('a plain place has no formula', () => {
    expect(rule(compileProgram(SOFT.replace('width / 2', '20')).document.features.find((f) => f.id === 'soft'))!.nearBy).toBeUndefined();
  });
});
