import { describe, expect, it } from 'vitest';
import { displayValue, formatMeasure, parseDimensionValue } from '../geometry/dimension-value';
import { dimensionGraphics, formatValue } from '../geometry/dimensions';
import { resolveSketch } from '../geometry/resolve';
import type { SketchConstraint, SketchEntity } from '../model/types';

describe('parseDimensionValue: what a value box or label accepts', () => {
  it('a plain number is in the unit of the dimension', () => {
    expect(parseDimensionValue('40', 'mm')).toEqual({ ok: true, expr: '40 mm', value: 40, unit: 'mm' });
    expect(parseDimensionValue('30', 'deg')).toEqual({ ok: true, expr: '30 deg', value: 30, unit: 'deg' });
  });

  it('a number with a unit is converted to the display unit', () => {
    const inch = parseDimensionValue('1.5 in', 'mm');
    expect(inch).toMatchObject({ ok: true, expr: '1.5 in', unit: 'mm' });
    if (inch.ok) expect(inch.value).toBeCloseTo(38.1, 9);
    const deg = parseDimensionValue('45°', 'deg');
    expect(deg).toMatchObject({ ok: true, expr: '45 deg', value: 45 });
  });

  it('an expression the expression language evaluates is accepted, with the unit added when it has none', () => {
    const r = parseDimensionValue('2 * 20 mm', 'mm');
    expect(r).toMatchObject({ ok: true, expr: '2 * 20 mm', value: 40 });
    const dimless = parseDimensionValue('2 * 20', 'mm');
    expect(dimless).toMatchObject({ ok: true, expr: '2 * 20 mm', value: 40 });
  });

  it('a name the dev host does not know is refused in plain words', () => {
    const r = parseDimensionValue('wall * 2', 'mm');
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/no value called wall/);
  });

  it('zero and negative values are refused', () => {
    expect(parseDimensionValue('-4', 'mm')).toMatchObject({ ok: false, error: 'A dimension must be greater than zero.' });
    expect(parseDimensionValue('0', 'mm')).toMatchObject({ ok: false });
  });

  it('an empty box is refused with a prompt', () => {
    const r = parseDimensionValue('   ', 'mm');
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/Type a value/);
  });

  it('a length typed for an angle, or an angle for a length, is refused by kind', () => {
    const len = parseDimensionValue('40 mm', 'deg');
    expect(len.ok).toBe(false);
    if (!len.ok) expect(len.error).toMatch(/That is a length/);
    const ang = parseDimensionValue('30 deg', 'mm');
    expect(ang.ok).toBe(false);
    if (!ang.ok) expect(ang.error).toMatch(/That is an angle/);
  });

  it('garbage is refused with the expected shape of the answer', () => {
    const r = parseDimensionValue('banana', 'mm');
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/no value called banana/);
  });

  it('a division by zero is refused in plain words', () => {
    const r = parseDimensionValue('10 mm / 0', 'mm');
    expect(r.ok).toBe(false);
  });

  it('displayValue reads stored expressions for labels, and gives null for names', () => {
    expect(displayValue('1.5 in', 'mm')).toBeCloseTo(38.1, 9);
    expect(displayValue('wall', 'mm')).toBeNull();
  });

  it('formatMeasure drops trailing zeros and keeps three decimals', () => {
    expect(formatMeasure(60)).toBe('60');
    expect(formatMeasure(38.1)).toBe('38.1');
    expect(formatMeasure(12.3456)).toBe('12.346');
  });
});

describe('dimension labels show the value in display units', () => {
  const entities: SketchEntity[] = [
    { id: 'a', kind: 'point', x: 0, y: 0 },
    { id: 'b', kind: 'point', x: 60, y: 0 },
    { id: 'l', kind: 'line', start: 'a', end: 'b' },
  ];
  const constraint = (expr: string): SketchConstraint => ({
    id: 'd1',
    enabled: true,
    constraint: { kind: 'distance', a: { entity: 'a', point: 'self' }, b: { entity: 'b', point: 'self' }, value: { expr } },
  });

  it('an inch value shows its millimetre value', () => {
    const sketch = resolveSketch(entities);
    const [g] = dimensionGraphics(sketch, [constraint('1.5 in')]);
    expect(g!.value).toBeCloseTo(38.1, 9);
    expect(g!.unit).toBe('mm');
    expect(formatValue(g!.kind, g!.value, g!.expr)).toBe('38.1');
  });

  it('an expression with no value in this sketch shows the expression itself', () => {
    const sketch = resolveSketch(entities);
    const [g] = dimensionGraphics(sketch, [constraint('wall * 2')]);
    expect(g!.value).toBeNull();
    expect(g!.unit).toBe('');
    expect(formatValue(g!.kind, g!.value, g!.expr)).toBe('wall * 2');
  });
});

describe('parseDimensionValue and displayValue with the document named values (P3-10)', () => {
  const scope = {
    env: new Map([['width', { kind: 'num' as const, value: 60, dim: { length: 1, angle: 0 } }]]),
    broken: new Map([['loop', { message: 'Circular reference: loop depends on itself. Change one of the names in that loop.', circular: true }]]),
  };
  it('reads a name from the scope and keeps the expression', () => {
    expect(parseDimensionValue('width / 2', 'mm', scope)).toEqual({ ok: true, expr: 'width / 2', value: 30, unit: 'mm' });
    expect(displayValue('width * 2', 'mm', scope)).toBe(120);
  });
  it('refuses a name it cannot read, with the reason in words', () => {
    expect(parseDimensionValue('loop', 'mm', scope)).toMatchObject({ ok: false, error: expect.stringMatching(/Circular reference/) });
    expect(parseDimensionValue('widht', 'mm', scope)).toMatchObject({ ok: false, error: expect.stringMatching(/Did you mean width/) });
  });
});
