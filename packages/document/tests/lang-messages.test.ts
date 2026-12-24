import { describe, expect, it } from 'vitest';
import { compileProgram } from '../src/lang';

const diags = (body: string) => compileProgram(`model("A")\n${body}\n`).diagnostics;
const DISC = 'd = sketch(on: XY) { c = circle(center: (0, 0), diameter: 20) }\ndisc = extrude(d, distance: 5 mm)\n';
const TAB = `${DISC}tab_s = sketch(on: XY) { r = rect(center: (10, 0), size: (6, 4)) }\ntab = extrude(tab_s, distance: 5 mm, join: disc)\n`;

describe('messages that say what to write', () => {
  it('a name used again gets a free one, and hears that the body keeps its name', () => {
    const [first] = diags(`${TAB}disc = circular_pattern(tab, about: Z, count: 4)`);
    expect(first).toMatchObject({ code: 'DUPLICATE_NAME', hint: expect.stringContaining('write disc_2 = ...') });
    expect(first!.hint).toContain("the body is still 'disc'");
  });

  it('an angle taken from a tangent gets the plain number', () => {
    expect(diags('param a = 20 deg\nparam inv = tan(a) - a')[0]).toMatchObject({ code: 'UNIT_MISMATCH', hint: expect.stringContaining('a / 1 rad') });
    expect(diags('param a = 20 deg\nparam inv = tan(a) - a / 1 rad')).toEqual([]);
    expect(diags('param w = 20 mm\nparam x = w + 3')[0]!.hint).toContain('3 mm');
  });

  it('moving a joined shape warns that the whole body goes along; moving a body does not', () => {
    expect(diags(`${TAB}up = move(tab, by: (0, 0, 5 mm))`)[0]).toMatchObject({ code: 'MOVES_WHOLE_BODY', severity: 'warning' });
    expect(diags(`${TAB}up = move(disc, by: (0, 0, 5 mm))`)).toEqual([]);
    expect(diags(`${TAB}up = move(tab, by: (0, 0, 5 mm), copy: true)`)).toEqual([]);
  });

  it('an arc that starts back along the side before it is told the other turn', () => {
    const way = (turn: string) => diags(`s = sketch(on: XZ) { way = path((0, 0), (0, 40), arc(to: (40, 80), center: (40, 40), turn: ${turn}), (70, 80), closed: false) }`);
    expect(way('ccw')[0]).toMatchObject({ code: 'ARC_TURNS_BACK', hint: expect.stringContaining('turn: cw') });
    expect(way('cw')).toEqual([]);
  });
});
