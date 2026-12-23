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

describe('a face named by the way it looks', () => {
  const on = (face: string, outline: string) => compileProgram(`model("P")\ns = sketch(on: XY) {\n  ${outline}\n}\nb = extrude(s, distance: 9 mm)\nt = sketch(on: ${face}) {\n  c = circle(center: (0, 4), diameter: 2 mm)\n}\n`);
  const box = 'r = rect(center: (0, 0), size: (20, 10))';
  it('is the same face as its other name, and can get a name of its own', () => {
    const plane = (r: ReturnType<typeof on>) => r.document.features.at(-1);
    expect(plane(on('b.right', box))).toEqual(plane(on('b.side(r_right)', box)));
    expect(plane(on('b.up', box))).toEqual(plane(on('b.top', box)));
    const named = compileProgram(`model("P")\ns = sketch(on: XY) {\n  ${box}\n}\nb = extrude(s, distance: 9 mm)\nwall = b.front\nf = fillet(edges(wall), radius: 1 mm)\n`);
    expect(named.diagnostics).toEqual([]);
  });
  it('is an error when no face or more than one looks that way', () => {
    expect(on('b.front', 'r = circle(center: (0, 0), diameter: 20 mm)').diagnostics[0]!.message).toMatch(/no flat face that looks front/);
    const two = on('b.back', 'o = path((0, 0), (30, 0), (30, 10), (20, 10), (20, 5), (10, 5), (10, 10), (0, 10))').diagnostics[0]!;
    expect(two.message).toMatch(/2 faces that look back/);
    expect(two.hint).toMatch(/Name one: b\.side\(o_3\), b\.side\(o_7\)/);
  });
});

describe('copies', () => {
  const vents = (inner: string) => compileProgram(`model("P")\ns = sketch(on: XY) {\n  v = grid(${inner}, center: (0, 0), count: (1, 3), spacing: (0, 8))\n}\nb = extrude(s, distance: 2 mm)\n`);
  it('may say that the shape is at (0, 0), and no other place', () => {
    expect(vents('slot(center: (0, 0), size: (20, 3))').diagnostics).toEqual([]);
    expect(vents('slot(center: (0, 0), size: (20, 3))').document).toEqual(vents('slot(size: (20, 3))').document);
    expect(vents('slot(center: (5, 0), size: (20, 3))').diagnostics[0]).toMatchObject({ code: 'BAD_COPY' });
  });
});

describe('expect', () => {
  const source = 'model("P")\nparam w = 20 mm\nexpect(size: (w, 10, 9))   # as asked\ns = sketch(on: XY) {\n  r = rect(center: (0, 0), size: (w, 10))\n}\nb = extrude(s, distance: 9 mm)\nexpect(hole: 3 mm, at: (w / 4, 0, 0))\n';
  it('makes no step, reads params, and stays in the text when the app changes the part', () => {
    const c = compileProgram(source);
    expect(c.diagnostics).toEqual([]);
    expect(c.expected).toMatchObject([{ size: [20, 10, 9] }, { hole: 3, at: [5, 0, 0] }]);
    expect(c.document.features.map((f) => f.id)).toEqual(['s', 'b']);
    const doc = { ...c.document, features: c.document.features.map((f) => (f.kind === 'extrude' ? { ...f, name: 'Block' } : f)) };
    const text = reconcile(source, doc);
    expect(text).toContain('expect(size: (w, 10, 9))   # as asked');
    expect(text).toContain('expect(hole: 3 mm, at: (w / 4, 0, 0))');
    expect(text).toContain('Block');
  });
  it('is an error when it says too little', () => {
    expect(compileProgram('model("P")\nexpect(hole: 3 mm)\n').diagnostics[0]).toMatchObject({ code: 'BAD_EXPECT' });
  });
});
