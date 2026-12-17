import { describe, expect, it } from 'vitest';
import type { Readout } from '@cad/document';
import { copyReadout, showReadout } from './measure-format';

const r = (value: number, unit: Readout['unit'], label = 'X'): Readout => ({ label, unit, value });

describe('showReadout', () => {
  it('shows lengths in mm, areas in mm2 and angles in degrees, to 3 decimals', () => {
    expect(showReadout(r(60, 'mm'))).toBe('60 mm');
    expect(showReadout(r(2400 - 36 * Math.PI, 'mm2'))).toBe('2286.903 mm²');
    expect(showReadout(r(90, 'deg'))).toBe('90°');
    expect(showReadout(r(120.00000001, 'deg'))).toBe('120°');
  });

  it('a value that rounds to a whole number shows without a fraction', () => {
    expect(showReadout(r(12.0004, 'mm'))).toBe('12 mm');
  });
});

describe('copyReadout', () => {
  it('copies the full precision of the kernel value with its unit', () => {
    const copied = copyReadout(r(2400 - 36 * Math.PI, 'mm2'));
    expect(copied.startsWith('2286.9026')).toBe(true);
    expect(copied.endsWith(' mm²')).toBe(true);
  });

  it('copies an angle with its degree sign and no mm suffix', () => {
    expect(copyReadout(r(60, 'deg'))).toBe('60°');
  });
});
