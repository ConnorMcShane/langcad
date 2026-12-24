// ADR-019: the program text is the model. Every step kind goes to text and comes back the same, and an edit made in the app
// changes only the statement it is about.
import { describe, expect, it } from 'vitest';
import { compileProgram } from '../src/lang/compile';
import { differences, printProgram, reconcile } from '../src/lang/reconcile';
import { tidyProgram } from '../src/lang/tidy';
import { sampleDocument } from '../src/testing/fixtures';
import type { ModelDocument } from '../src/schema/types';
import { allKindsDocument } from './step-kinds-fixture';
import { p8Document } from './sketch-kinds-fixture';

function roundTrip(doc: ModelDocument): { text: string; raw: string[] } {
  const text = printProgram(doc);
  const back = compileProgram(text, { id: doc.id });
  const d = differences(back, doc);
  expect({ features: [...d.features], params: [...d.params], other: d.other, text: d.other ? text : '' }).toEqual({ features: [], params: [], other: false, text: '' });
  expect(reconcile(text, doc)).toBe(text);
  return { text, raw: [...text.matchAll(/^(\S+)(?: ".*?")? = raw\(/gm)].map((m) => m[1]!) };
}

describe('history -> text -> history', () => {
  it.each([
    ['the sample part', sampleDocument],
    ['every kind of phase 7', allKindsDocument],
    ['every kind of phase 8', p8Document],
  ])('%s comes back the same', (_n, make) => {
    const r = roundTrip(make());
    expect(r.raw).toEqual([]);
  });
});

describe('parts that are placed, and fits as words (ADR-024)', () => {
  const PARTS = `model("A")
param rod = 6 mm
base_sketch = sketch(on: XY) {
  outline = rect(center: (0, 0), size: (40, 40))
  bore = circle(center: (0, 0), diameter: rod + sliding)
}
base = extrude(base_sketch, distance: 10 mm)
wheel_sketch = sketch(on: XY) {
  rim = circle(center: (80, 0), diameter: 30 mm)
  bore = circle(center: (80, 0), diameter: rod + tight)
}
wheel = extrude(wheel_sketch, distance: 5 mm)
`;
  it('come back the same, and the words stay', () => {
    const c = compileProgram(`${PARTS}second = place(wheel, face: wheel.bottom, on: base.right, gap: loose, axis: wheel.side(bore), around: Y, turn: 30 deg, copy: true)
third = place(wheel, axis: wheel.side(bore), around: second.side(bore))
`);
    expect(c.diagnostics).toEqual([]);
    const { text, raw } = roundTrip(c.document);
    expect(raw).toEqual([]);
    expect(text).toContain('rod + sliding');
    expect(text).toContain('gap: loose');
  });

  it('a param with the name of a fit gets another name everywhere, so an own size for it works', () => {
    const own = tidyProgram(PARTS.replace('param rod', 'param sliding = 0.2 mm\nparam rod'));
    expect(own.source).toContain('param sliding_size = 0.2 mm');
    expect(own.source).toContain('rod + sliding_size');
    expect(compileProgram(own.source).diagnostics).toEqual([]);
  });

  it('a gear that was moved cannot be joined by gears(...), which would turn it about the wrong place', () => {
    const c = compileProgram(`model("A")
a_sketch = sketch(on: XY) { a = gear(center: (0, 0), teeth: 12, module: 2 mm) }
a = extrude(a_sketch, distance: 5 mm)
b_sketch = sketch(on: XY) { b = gear(teeth: 24, meets: a_sketch.a) }
b = extrude(b_sketch, distance: 5 mm)
up = move(b, by: (0, 0, 5 mm))
drive = gears(a, b)
`);
    expect(c.diagnostics.map((d) => d.code)).toEqual(['GEAR_MOVED']);
  });
});

describe('standard parts', () => {
  const lines = ['lid_inserts = insert("M3", at: [(-15, 0, t), (15, 0, t)], facing: -Y)', 'bolts = screw("M5", length: 2 * t, at: [(-15, 0, t), (15, 0, t)])', 'side = screw("M3", length: 8 mm, head: countersunk, at: (0, 0, 0), facing: -X)', 'nuts = nut("M2.5", at: (0, 0, 0), facing: -Z, turn: 30 deg)', 'ring = washer("M8", at: (1 mm, 2 mm, 3 mm))', 'wheel = bearing("608", at: (0, 0, t))', 'drive = motor("NEMA17", length: 48 mm, at: (0, 0, t), facing: -Y, turn: 45 deg)', 'arm = motor("SG90", at: (0, 0, t))', 'computer = part("raspberry-pi-5", at: [(0, 0, t), (0, 90, t)], facing: -Z, turn: 90 deg)', `lamp = part("Lamp holder, E27", at: (0, 0, t), facing: -Y, sha256: "${'a1'.repeat(32)}")`];
  it('come back the same', () => {
    const c = compileProgram(`model("A")\nparam t = 8 mm\n${lines.join('\n')}\n`);
    expect(c.diagnostics).toEqual([]);
    const { text, raw } = roundTrip(c.document);
    expect(raw).toEqual([]);
    expect(text).toContain('head: countersunk');
    expect(text).toContain('facing: -Z, turn: 30 deg');
  });

  it('say what there is when a size, a place or a direction is wrong, and leave the words free as names', () => {
    const code = (l: string): string => compileProgram(`model("A")\n${l}\n`).diagnostics.map((d) => `${d.code} ${d.hint ?? ''}`).join();
    expect(code('a = screw("M7", length: 10, at: (0, 0, 0))')).toContain('BAD_SIZE There are: "M2"');
    expect(code('a = motor("MG996R", at: (0, 0, 0))')).toContain('BAD_SIZE There are: "NEMA17"');
    expect(code('a = motor("SG90", length: 30 mm, at: (0, 0, 0))')).toContain('UNKNOWN_SETTING');
    expect(code('a = motor("NEMA 17", at: (0, 0, 0))')).toBe('');
    expect(code('a = part("Raspberry Pi 5", at: (0, 0, 0))')).toBe('');
    expect(code('a = part("Lamp", at: (0, 0, 0), sha256: "a1")')).toContain('BAD_FILE');
    expect(code('a = part("slider", at: (0, 0, 0))')).toContain('NO_SUCH_PART Near it: part("fader-15mm")');
    expect(code('a = part("toaster", at: (0, 0, 0))')).toContain('NO_SUCH_PART It has: potentiometer-16mm');
    expect(code('part = nut("M5", at: (0, 0, 0))')).toBe('');
    expect(code('a = nut("M5", at: (0, 0))')).toContain('EXPECTED_POINT');
    expect(code('a = nut("M5", at: (0, 0, 0), facing: up)')).toContain('BAD_DIRECTION');
    expect(code('a = bearing(608, at: (0, 0, 0))')).toBe('');
    expect(code('s = sketch(on: XY) { nut = circle(center: (0, 0), diameter: 5) }\nscrew = extrude(s, distance: 5 mm)\nbearing = fillet(edges(screw.top), radius: 1 mm)')).toBe('');
  });
});
