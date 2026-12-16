import { describe, expect, it } from 'vitest';
import { NumericEntry } from './numeric';
import { lengthField, readLength } from './length-field';

describe('readLength', () => {
  it('reads a plain number as millimetres and stores it with its unit', () => {
    expect(readLength('5')).toEqual({ ok: true, expr: '5 mm', value: 5 });
  });

  it('reads a formula and stores the typed expression', () => {
    const r = readLength('2 * 3');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value).toBeCloseTo(6, 9);
      expect(r.expr).toContain('2 * 3');
    }
  });

  it('refuses an empty entry, zero and a negative length, in plain words', () => {
    for (const text of ['', '0', '-3']) {
      const r = readLength(text);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.message.length).toBeGreaterThan(0);
    }
  });

  it('refuses a name that is not defined, and says so', () => {
    const r = readLength('nothere * 2');
    expect(r.ok).toBe(false);
  });
});

describe('an expression field', () => {
  it('takes letters and operators, where a plain field takes only digits', () => {
    const plain = new NumericEntry();
    plain.setFields([{ label: 'Radius', unit: 'mm' }]);
    expect(plain.acceptsChar('w')).toBe(false);
    expect(plain.acceptsChar('5')).toBe(true);

    const expr = new NumericEntry();
    expr.setFields([lengthField('Radius', () => ({ names: [], lookup: () => undefined } as never))]);
    expect(expr.acceptsChar('w')).toBe(true);
    expect(expr.acceptsChar('*')).toBe(true);
    expect(expr.acceptsChar('#')).toBe(false);
  });

  it('reads its typed text through the field parser', () => {
    const e = new NumericEntry();
    e.setFields([lengthField('Radius', () => ({ names: [], lookup: () => undefined } as never))]);
    for (const ch of '2 * 3') e.type(ch);
    expect(e.text(0)).toBe('2 * 3');
    expect(e.value(0)).toBeCloseTo(6, 9);
    expect(e.invalid(0)).toBe(false);
  });
});
