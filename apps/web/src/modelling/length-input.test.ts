// Typed lengths: the document's parser reads them, units convert to mm, and limits and output format are checked here.

import { describe, expect, it } from 'vitest';
import { formatMm, LENGTH_LIMITS_MM, LENGTH_UNITS, lengthText, parseLengthMm } from './length-input';

function mmOf(text: string): number {
  const r = parseLengthMm(text);
  if (!r.ok) throw new Error(`expected ${text} to parse: ${r.message}`);
  return r.mm;
}

describe('parseLengthMm', () => {
  it('a bare number is mm, the document display unit', () => {
    expect(mmOf('25')).toBe(25);
    expect(mmOf('  2.5  ')).toBe(2.5);
  });

  it('the parser units convert to mm: inches, centimetres, metres', () => {
    expect(mmOf('1 in')).toBeCloseTo(25.4, 9);
    expect(mmOf('2.5 cm')).toBeCloseTo(25, 9);
    expect(mmOf('0.5 m')).toBeCloseTo(500, 9);
    expect(mmOf('30 mm')).toBe(30);
  });

  it('an empty entry is refused with what to type', () => {
    const r = parseLengthMm('   ');
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.message).toContain('Enter a length');
  });

  it('a unit of another quantity is refused by name, and the message says which units lengths use', () => {
    const r = parseLengthMm('30 kg');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toBe('kg is a mass unit, not a length. Lengths use mm, cm, m, in or ft.');
  });

  it('an unknown unit is refused, and the message lists the units that are accepted', () => {
    const r = parseLengthMm('30 furlong');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.message).toContain('does not know');
      expect(r.message).toContain(LENGTH_UNITS.join(', '));
    }
  });

  it('a word that merely names a prototype property is not a unit', () => {
    const r = parseLengthMm('30 constructor');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain('does not know (constructor)');
  });

  it('an angle is refused as an angle', () => {
    const r = parseLengthMm('30 deg');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain('is an angle');
  });

  it('a value below the kernel minimum is refused with the minimum, not written', () => {
    const r = parseLengthMm('0.0000001 mm');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain(`below the smallest length the kernel builds, ${formatMm(LENGTH_LIMITS_MM.min)} mm`);
  });

  it('a value above the kernel maximum is refused', () => {
    const r = parseLengthMm('2000000 mm');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain('above the largest length');
  });

  it('zero and negative lengths are refused (below the minimum)', () => {
    expect(parseLengthMm('0').ok).toBe(false);
    expect(parseLengthMm('-5 mm').ok).toBe(false);
  });
});

describe('formatMm', () => {
  it('writes fixed notation with no exponent, down to the kernel minimum', () => {
    expect(formatMm(30)).toBe('30');
    expect(formatMm(0.5)).toBe('0.5');
    expect(formatMm(LENGTH_LIMITS_MM.min)).toBe('0.000001');
    expect(formatMm(1e-7)).toBe('0.0000001');
    expect(formatMm(1e-7)).not.toMatch(/e/i);
  });

  it('a value formatted is read back by the parser to the same length', () => {
    for (const v of [1, 0.25, 12.5, 999.999999, LENGTH_LIMITS_MM.min]) {
      expect(mmOf(`${formatMm(v)} mm`)).toBeCloseTo(v, 9);
    }
  });
});

describe('lengthText', () => {
  it('shows a plain length in mm, and any other expression as it is', () => {
    expect(lengthText('20 mm')).toBe('20');
    expect(lengthText('1 in')).toBe('25.4');
    expect(lengthText('depth * 2')).toBe('depth * 2');
  });
});
