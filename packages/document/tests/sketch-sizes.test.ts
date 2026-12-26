// A size that is changed in a sketch goes back to the words it was written in: rect(...), grid(...) and ring(...) keep their form.
import { describe, expect, it } from 'vitest';
import { compileProgram, follow, reconcile, sizesTogether, type ModelDocument } from '@cad/language';

const PLATE = `model("Plate")
param w = 60 mm
s = sketch(on: XY) {
  edge = rect(center: (0, 0), size: (w, 40))   # the outline
  holes = grid(circle(diameter: 4 mm), center: (0, 0), count: (3, 2), spacing: (15, 20))
  bolt = ring(circle(radius: 1.5 mm), center: (0, 0), diameter: 12 mm, count: 4)
  a = circle(center: (25, 0), diameter: 3 mm) # one more
}
plate = extrude(s, distance: 4 mm)
`;

type Size = readonly [entity: string, kind: string, expr: string];
function resize(source: string, ...sizes: readonly Size[]): ModelDocument {
  const c = compileProgram(source);
  expect(c.diagnostics).toEqual([]);
  return {
    ...c.document,
    features: c.document.features.map((f) =>
      f.kind !== 'sketch' ? f : { ...f, constraints: f.constraints.map((k) => {
        const hit = sizes.find(([entity, kind]) => k.constraint.kind === kind && JSON.stringify(k.constraint).includes(`"${entity}"`));
        return hit ? ({ ...k, constraint: { ...k.constraint, value: { expr: hit[2] } } } as typeof k) : k;
      }) },
    ),
  };
}
const after = (...sizes: readonly Size[]): string | undefined => follow(PLATE, resize(PLATE, ...sizes))?.source;

describe('a size changed in a sketch', () => {
  it('is written where a circle says it, and the comment stays', () => {
    expect(after(['a', 'diameter', '5 mm'])).toBe(PLATE.replace('diameter: 3 mm', 'diameter: 5 mm'));
  });
  it('of one hole of a grid or a ring is the size of all of them', () => {
    expect(after(['holes_2', 'diameter', 'w / 10'])).toBe(PLATE.replace('diameter: 4 mm', 'diameter: w / 10'));
    expect(after(['bolt_4', 'radius', '2 mm'])).toBe(PLATE.replace('radius: 1.5 mm', 'radius: 2 mm'));
  });
  it('of a rect keeps it about its center', () => {
    const edited = resize(PLATE, ['edge_p1', 'horizontalDistance', 'w + 10 mm']);
    const r = follow(PLATE, edited)!;
    expect(r.source).toBe(PLATE.replace('size: (w, 40)', 'size: (w + 10 mm, 40)'));
    const s = r.document.features[0]!;
    expect(s.kind === 'sketch' && s.entities.find((e) => e.id === 'edge_p1')).toMatchObject({ x: -35, y: -20 });
  });
  it('and two at once are both written', () => {
    expect(after(['a', 'diameter', '5 mm'], ['edge_p2', 'verticalDistance', '44 mm'])).toBe(PLATE.replace('diameter: 3 mm', 'diameter: 5 mm').replace('(w, 40)', '(w, 44 mm)'));
  });
  it('two sizes for copies of one shape cannot be said there', () => {
    expect(after(['holes_1', 'diameter', '5 mm'], ['holes_2', 'diameter', '6 mm'])).not.toBeDefined();
  });
  it('with a circle added in the same visit: the shapes keep their form, and the circle is a line more', () => {
    const edited = resize(PLATE, ['edge_p1', 'horizontalDistance', 'w + 10 mm'], ['holes_2', 'diameter', '5 mm']);
    const more: ModelDocument = {
      ...edited,
      features: edited.features.map((f) => f.kind !== 'sketch' ? f : {
        ...f,
        entities: [...f.entities, { id: 'p9', kind: 'point', x: 0, y: 14 }, { id: 'c9', kind: 'circle', center: 'p9', radius: 2 }],
        constraints: [...f.constraints, { id: 'd9', enabled: true, constraint: { kind: 'diameter', entity: 'c9', value: { expr: '4 mm' } } }],
      }),
    };
    // The other copies follow too, as they do in the sketcher.
    const all = { ...more, features: more.features.map((f) => f.kind !== 'sketch' ? f : { ...f, constraints: f.constraints.map((k) => JSON.stringify(k).includes('"holes_') && k.constraint.kind === 'diameter' ? { ...k, constraint: { ...k.constraint, value: { expr: '5 mm' } } } : k) }) } as ModelDocument;
    for (const doc of [more, all]) {
      const r = follow(PLATE, doc)!;
      expect(r.source).toContain('  edge = rect(center: (0, 0), size: (w + 10 mm, 40))   # the outline\n  holes = grid(circle(diameter: 5 mm), center: (0, 0), count: (3, 2), spacing: (15, 20))\n');
      expect(r.source).toContain('c9 = circle(p9');
      expect(r.source.split('\n').length).toBeLessThanOrEqual(PLATE.split('\n').length + 3);
      expect(compileProgram(r.source).diagnostics).toEqual([]);
    }
  });
  it('tells which sizes are one in the text', () => {
    const groups = [...new Set(sizesTogether(PLATE, 's').values())].map((g) => g.length);
    expect(groups).toEqual([6, 4]);
  });
  it('a label that is dragged changes nothing in the text of a shape, and stays where it was put', () => {
    const c = compileProgram(PLATE);
    const at = (doc: ModelDocument, id: string): unknown => { const f = doc.features[0]!; return f.kind === 'sketch' && f.constraints.find((k) => k.id === id)?.labelOffset; };
    const s = c.document.features[0]!;
    const id = (s.kind === 'sketch' && s.constraints.find((k) => k.constraint.kind === 'horizontalDistance')?.id) || '';
    const move = (doc: ModelDocument): ModelDocument => ({ ...doc, features: doc.features.map((f) => (f.kind === 'sketch' ? { ...f, constraints: f.constraints.map((k) => (k.id === id ? { ...k, labelOffset: { dx: 3, dy: 4 } } : k)) } : f)) });
    expect(reconcile(PLATE, move(c.document))).toBe(PLATE);
    const r = follow(PLATE, move(resize(PLATE, ['a', 'diameter', '5 mm'])))!;
    expect(r.source).toBe(PLATE.replace('diameter: 3 mm', 'diameter: 5 mm'));
    expect(at(r.document, id)).toEqual({ dx: 3, dy: 4 });
  });
});
