import { describe, expect, it } from 'vitest';
import { compileProgram } from '../src/lang/compile';
import { reconcile } from '../src/lang/reconcile';

const part = (on: string, more: string): string => `model("P")\ns = sketch(on: XY) {\n  r = rect(center: (0, 0), size: (20, 10))\n}\nb = extrude(s, distance: 9 mm)\nt = sketch(on: ${on}) {\n  c = circle(center: (0, 0), diameter: 4 mm)\n}\nk = extrude(t, through: true, cut: b${more})\n`;
const direction = (source: string): unknown => {
  const f = compileProgram(source).document.features.at(-1);
  return f?.kind === 'extrude' ? f.direction : undefined;
};

describe('a cut all the way through', () => {
  it.each([
    ['XZ', '', { kind: 'symmetric' }],
    ['XZ', ', flip: false', { kind: 'oneSide', flip: false }],
    ['XZ', ', flip: true', { kind: 'oneSide', flip: true }],
    ['b.top', '', { kind: 'oneSide', flip: true }],
    ['b.top', ', flip: true', { kind: 'oneSide', flip: false }],
    ['b.top', ', symmetric: true', { kind: 'symmetric' }],
  ])('from %s with "%s" goes the right way, and is written back as the same cut', (on, more, dir) => {
    const source = part(on, more);
    expect(compileProgram(source).diagnostics).toEqual([]);
    expect(direction(source)).toEqual(dir);
    expect(direction(reconcile('', compileProgram(source).document))).toEqual(dir);
  });
});

describe('an arc in a path', () => {
  it('takes the place where it ends with or without the word to', () => {
    const outline = (arc: string): unknown => compileProgram(`model("P")\ns = sketch(on: XY) {\n  o = path((0, 0), (20, 0), (20, 6), ${arc}, (0, 6))\n}\nb = extrude(s, distance: 2 mm)\n`);
    const named = outline('arc(to: (14, 12), center: (14, 6))') as { diagnostics: unknown; document: { features: unknown } };
    const plain = outline('arc((14, 12), center: (14, 6))') as typeof named;
    expect(plain.diagnostics).toEqual([]);
    expect(plain.document.features).toEqual(named.document.features);
  });
});
