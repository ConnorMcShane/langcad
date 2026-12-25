// ADR-019: the program text is the model. Every step kind goes to text and comes back the same, and an edit made in the app
// changes only the statement it is about.
import { describe, expect, it } from 'vitest';
import { compileProgram, differences, type ModelDocument, printProgram, reconcile, tidyProgram } from '@cad/language';
import { sampleDocument } from '../src/testing/fixtures';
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

describe('one of several edges between the same two faces', () => {
  const PLATE = `model("A")
param wide = 40 mm
s = sketch(on: XY) { o = rect(center: (0, 0), size: (wide, 40)) }
plate = extrude(s, distance: 10 mm)
`;
  it.each(['(12, -20, 10)', '(wide / 2 - 8 mm, -20 mm, 10 mm)'])('is named with near: %s, and comes back the same', (near) => {
    const c = compileProgram(`${PLATE}soft = fillet(edge(plate.top, plate.side(o_bottom), near: ${near}), radius: 1 mm)\n`);
    expect(c.diagnostics).toEqual([]);
    const soft = c.document.features.find((f) => f.id === 'soft');
    expect(soft?.kind === 'fillet' && soft.edges[0]).toMatchObject({ cardinality: 'one', query: { kind: 'select', between: ['plate/cap:top', 'plate/lat:o_bottom'], near: [12, -20, 10] } });
    const { text, raw } = roundTrip(c.document);
    expect(raw).toEqual([]);
    expect(text).toContain('edge(plate.top, plate.side(o_bottom), near: (');
  });

  it('near: needs a place, and does not go with many:', () => {
    const code = (more: string) => compileProgram(`${PLATE}soft = fillet(edge(plate.top, plate.side(o_bottom), ${more}), radius: 1 mm)\n`).diagnostics[0]?.code;
    expect(code('near: 4 mm')).toBe('EXPECTED_POINT');
    expect(code('near: (0, 0, 0), many: true')).toBe('NAMED_FACES');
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

describe('standard parts on a sketch', () => {
  const program = (line: string): string => `model("Desk")
s = sketch(on: XY) {
  a = point((5, 5))
  b = circle(center: (20, 5), diameter: 4)
  win = rect(center: (50, 20), size: (30, 10))
  soft = rect(center: (50, 40), size: (30, 10), corner_radius: 2)
  gap = slot(center: (80, 10), size: (30, 4))
}
${line}
`;
  const on = (line: string): unknown => {
    const c = compileProgram(program(line));
    expect(c.diagnostics).toEqual([]);
    const f = c.document.features.at(-1)!;
    // Written out and read again, it says the same.
    const again = compileProgram(printProgram(c.document));
    expect(again.diagnostics).toEqual([]);
    expect(again.document.features.at(-1)).toEqual(f);
    return f.kind === 'standardPart' ? [f.places, f.on] : undefined;
  };

  it('take a point, a circle, the middle of a shape, a list or the whole sketch', () => {
    const at = (...spots: string[][]) => [[], { sketchId: 's', spots }];
    expect(on('n = nut("M3", at: s.a)')).toEqual(at(['a']));
    expect(on('n = nut("M3", at: s)')).toEqual(at(['a'], ['b_c']));
    expect(on('n = part("fader-30mm", at: [s.b, s.win, s.soft, s.gap], turn: 90 deg)')).toEqual(at(['b_c'], ['win_p1', 'win_p3'], ['soft_c1', 'soft_c3'], ['gap_c1', 'gap_c2']));
    expect(on('n = nut("M3", at: middle(s.a, s.win_p1), flip: true)')).toEqual([[], { sketchId: 's', spots: [['a', 'win_p1']], flip: true }]);
  });

  it('say what is wrong with the place or the direction', () => {
    const code = (line: string): string | undefined => compileProgram(program(line)).diagnostics[0]?.code;
    expect(code('n = nut("M3", at: s.a, facing: -Z)')).toBe('ONE_DIRECTION');
    expect(code('n = nut("M3", at: (0, 0, 0), flip: true)')).toBe('ONE_DIRECTION');
    expect(code('n = nut("M3", at: [s.a, (0, 0, 0)])')).toBe('EXPECTED_POINT');
    expect(code('n = nut("M3", at: s.nothing)')).toBe('UNKNOWN_NAME');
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
    expect(code('a = part("toaster", at: (0, 0, 0))')).toContain('NO_SUCH_PART It has Controls (');
    expect(code('part = nut("M5", at: (0, 0, 0))')).toBe('');
    expect(code('a = nut("M5", at: (0, 0))')).toContain('EXPECTED_POINT');
    expect(code('a = nut("M5", at: (0, 0, 0), facing: up)')).toContain('BAD_DIRECTION');
    expect(code('a = bearing(608, at: (0, 0, 0))')).toBe('');
    expect(code('s = sketch(on: XY) { nut = circle(center: (0, 0), diameter: 5) }\nscrew = extrude(s, distance: 5 mm)\nbearing = fillet(edges(screw.top), radius: 1 mm)')).toBe('');
  });
});
