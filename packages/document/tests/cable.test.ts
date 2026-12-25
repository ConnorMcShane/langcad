// Cables (ADR-042): the way they take, and the step in the language.
import { describe, expect, it } from 'vitest';
import { cableRoute, compileProgram, printProgram, type CableRoute } from '../src/index';

type V3 = readonly [number, number, number];
const route = (places: readonly V3[], bend: number): CableRoute => {
  const r = cableRoute(places, bend);
  if ('kind' in r) throw new Error(r.kind);
  return r;
};

describe('the way of a cable', () => {
  it('is straight between two places', () => {
    expect(route([[0, 0, 0], [30, 40, 0]], 5)).toMatchObject({ start: [0, 0, 0], length: 50, segments: [{ kind: 'line', to: [30, 40, 0] }] });
  });
  it('bends round a corner, and its length counts the bend', () => {
    const r = route([[0, 0, 0], [50, 0, 0], [50, 0, 40]], 10);
    expect(r.length).toBeCloseTo(40 + 30 + 5 * Math.PI, 9);
    expect(r.segments.map((s) => s.kind)).toEqual(['line', 'arc', 'line']);
    const bend = r.segments[1]!;
    if (bend.kind !== 'arc') throw new Error('not a bend');
    // Its middle is 10 mm from the centre of the bend, on the side of the corner.
    expect(bend.via[0]).toBeCloseTo(40 + 10 * Math.SQRT1_2, 9);
    expect(bend.via[2]).toBeCloseTo(10 - 10 * Math.SQRT1_2, 9);
    expect(bend.to[0]).toBeCloseTo(50, 9);
    expect(bend.to[2]).toBeCloseTo(10, 9);
  });
  it('goes straight through a place that lies on the line', () => {
    expect(route([[0, 0, 0], [10, 0, 0], [30, 0, 0]], 5).length).toBeCloseTo(30, 9);
  });
  it('says where there is no room', () => {
    expect(cableRoute([[0, 0, 0], [5, 0, 0], [5, 30, 0]], 10)).toMatchObject({ kind: 'tight', at: 0, has: 5 });
    expect(cableRoute([[0, 0, 0], [20, 0, 0], [5, 0, 0]], 1)).toEqual({ kind: 'back', at: 1 });
    expect(cableRoute([[0, 0, 0], [0, 0, 0], [5, 0, 0]], 1)).toEqual({ kind: 'same', at: 0 });
  });
});

describe('cable in the language', () => {
  const SOURCE = 'model("A")\nparam thick = 3 mm\npower = cable(from: (0, 0, 5 mm), to: (80 mm, 30 mm, 5 mm), via: [(20 mm, 0, 5 mm), (60 mm, 30 mm, 5 mm)], diameter: thick, bend: 4 * thick)\nplain = cable(from: (0, 0, 0), to: (0, 0, 20 mm), diameter: 1.5 mm, pins: ("Pico GP5", "encoder A"))\ns = sketch(on: XY) {\n  o = rect(center: (0, 0), size: (200, 200))\n}\nblock = extrude(s, distance: 10 mm)\ngroove = channel(block, cable: power, open: Z, play: 0.4 mm)\ntunnel = channel(block, cable: plain)\n';
  it('is written back as it was read', () => {
    const a = compileProgram(SOURCE);
    expect(a.diagnostics).toEqual([]);
    expect(a.document.features).toMatchObject([
      { id: 'power', kind: 'cable', diameter: { expr: 'thick' }, bend: { expr: '4 * thick' } },
      { id: 'plain', kind: 'cable', diameter: { expr: '1.5 mm' }, pins: ['Pico GP5', 'encoder A'] },
      { kind: 'sketch' }, { kind: 'extrude' },
      { id: 'groove', kind: 'channel', target: 'block', cable: { featureId: 'power' }, open: 'Z', play: { expr: '0.4 mm' } },
      { id: 'tunnel', kind: 'channel', target: 'block', cable: { featureId: 'plain' } },
    ]);
    const text = printProgram(a.document);
    expect(text).not.toContain('raw(');
    const b = compileProgram(text);
    expect(b.diagnostics).toEqual([]);
    expect(b.document.features).toEqual(a.document.features);
  });
  it('pins are two names', () => {
    const codes = (pins: string) => compileProgram(`model("A")\nw = cable(from: (0, 0, 0), to: (0, 0, 20), diameter: 1 mm, pins: ${pins})`).diagnostics.map((d) => d.code);
    expect(codes('("a", "b")')).toEqual([]);
    expect(codes('("a", "b", "c")')).toEqual(['EXPECTED_PINS']);
    expect(codes('"a"')).toEqual(['EXPECTED_PINS']);
    expect(codes('("a", " ")')).toEqual(['EXPECTED_PINS']);
  });
  it('a channel wants a cable', () => {
    const c = compileProgram(`${SOURCE}odd = channel(block, cable: block)`);
    expect(c.diagnostics.map((d) => d.code)).toEqual(['NOT_A_CABLE']);
  });
  it('asks for places in space', () => {
    const c = compileProgram('model("A")\nw = cable(from: (0, 0), to: (0, 0, 20 mm), diameter: 1.5 mm)');
    expect(c.diagnostics.map((d) => d.code)).toEqual(['EXPECTED_POINT']);
  });
});
