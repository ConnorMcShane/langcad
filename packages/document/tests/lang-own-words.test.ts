// A step changed in the app keeps the words of the program for everything that was not changed.
import { compileProgram, type Feature, type ModelDocument, type MoveFeature, reconcile } from '@cad/language';
import { describe, expect, it } from 'vitest';

const START = `model("Own words")
param wall = 4 mm
s = sketch(on: XY) { r = rect(center: (0, 0), size: (60, 40)) }
plate = extrude(s, distance: 10)
marks = sketch(on: plate.top) {
  a = point((-20, -10))
  b = point((20, -10))
  c = point((20, 10))
}
`;
function edit(line: string, change: (f: Feature) => Feature): string {
  const source = `${START}${line}\n`;
  const c = compileProgram(source, { id: 'd' });
  expect(c.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const features = c.document.features.map((f, i, all) => (i === all.length - 1 ? change(f) : f));
  const text = reconcile(source, { ...c.document, features } as ModelDocument);
  expect(text.startsWith(START)).toBe(true);
  return text.slice(START.length).trim();
}

describe('a changed step', () => {
  it('still drills every mark of the sketch when the diameter changes', () => {
    expect(edit('h = hole(marks, diameter: 3, through: true)  # for screws', (f) => ({ ...f, diameter: { expr: '4 mm' } }) as Feature)).toBe('h = hole(marks, diameter: 4 mm, through: true)  # for screws');
  });
  it('keeps the layout over several lines', () => {
    expect(edit('h = hole(\n  marks,\n  diameter: 3,  # M3\n  depth: 2 * wall,\n)', (f) => ({ ...f, diameter: { expr: '4 mm' } }) as Feature)).toBe('h = hole(\n  marks,\n  diameter: 4 mm,  # M3\n  depth: 2 * wall,\n)');
  });
  it('changes one number of a place', () => {
    expect(edit('b = move(plate, by: (40, 0, wall))', (f) => ({ ...f, offset: { ...(f as MoveFeature).offset, x: { expr: '41 mm' } } }) as Feature)).toBe('b = move(plate, by: (41 mm, 0, wall))');
  });
  it('keeps the short names of faces', () => {
    expect(edit('d = draft([plate.front, plate.back], angle: 3 deg, neutral: XY)', (f) => ({ ...f, angle: { expr: '5 deg' } }) as Feature)).toBe('d = draft([plate.front, plate.back], angle: 5 deg, neutral: XY)');
  });
  it('is written anew when one setting takes the place of another', () => {
    const text = edit('h = hole(marks, diameter: 3, through: true)', (f) => ({ ...f, depth: { kind: 'blind', depth: { expr: '5 mm' } } }) as Feature);
    expect(text).toContain('depth: 5 mm');
    expect(text).not.toContain('through');
  });
  it('says each hole when one mark is taken out', () => {
    const text = edit('h = hole(marks, diameter: 3, through: true)', (f) => ({ ...f, points: ((f as Extract<Feature, { kind: 'hole' }>).points ?? []).slice(1) }) as Feature);
    expect(text).not.toContain('hole(marks,');
    expect(text).toContain('diameter: 3');
  });
});
