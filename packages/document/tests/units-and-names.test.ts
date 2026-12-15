import { describe, expect, it } from 'vitest';
import { evaluateQuantity, ExpressionError, LENGTH, ANGLE, parameterNameRefusal, unitProblemText, chainText } from '../src/index';
import { isValidParameterName } from '../src/expr/ast';

function codeOf(src: string): { code: string; message: string } | null {
  try {
    evaluateQuantity(src, new Map());
    return null;
  } catch (err) {
    if (err instanceof ExpressionError) return { code: err.code, message: err.message };
    throw err;
  }
}

describe('units', () => {
  it('ft is a length: 2 ft is 609.6 mm', () => {
    const q = evaluateQuantity('2 ft', new Map());
    expect(q.value).toBeCloseTo(609.6, 9);
  });

  it('a unit of another quantity is named as one, with the code WRONG_UNIT', () => {
    expect(codeOf('30 kg')).toEqual({ code: 'WRONG_UNIT', message: 'kg is a mass unit' });
    expect(codeOf('5 min')).toEqual({ code: 'WRONG_UNIT', message: 'min is a time unit' });
  });

  it('a word that is not a unit is UNKNOWN_UNIT', () => {
    expect(codeOf('5 furlong')).toEqual({ code: 'UNKNOWN_UNIT', message: 'furlong is not a unit this app knows' });
  });

  it('the words for a length or angle field say which units to use', () => {
    expect(unitProblemText('WRONG_UNIT', 'kg is a mass unit', LENGTH)).toBe('kg is a mass unit, not a length. Lengths use mm, cm, m, in or ft.');
    expect(unitProblemText('UNKNOWN_UNIT', 'furlong is not a unit this app knows', LENGTH)).toBe(
      'furlong is not a unit this app knows. Lengths use mm, cm, m, in or ft.',
    );
    expect(unitProblemText('WRONG_UNIT', 'kg is a mass unit', ANGLE)).toBe('kg is a mass unit, not an angle. Angles use deg or rad.');
  });
});

describe('parameter names', () => {
  it('a function name is refused with the reason', () => {
    expect(parameterNameRefusal('sin')?.message).toBe('sin is a function name, so it cannot be a parameter name');
    expect(isValidParameterName('sin')).toBe(false);
  });

  it('a unit name is refused with the reason, for mm and for m', () => {
    expect(parameterNameRefusal('mm')?.message).toBe('mm is a unit name, so it cannot be a parameter name');
    expect(parameterNameRefusal('m')?.code).toBe('RESERVED_NAME');
    expect(parameterNameRefusal('kg')?.message).toBe('kg is a unit name, so it cannot be a parameter name');
  });

  it('a constant is refused with the reason, and an ordinary name is accepted', () => {
    expect(parameterNameRefusal('pi')?.message).toBe('pi is a constant, so it cannot be a parameter name');
    expect(parameterNameRefusal('wall_thickness')).toBeNull();
    expect(parameterNameRefusal('1st')?.code).toBe('INVALID_NAME');
  });
});

describe('dependency paths', () => {
  it('a path reads in order and closes on its first name', () => {
    expect(chainText(['a', 'b', 'a'])).toBe('a depends on b, which depends on a');
    expect(chainText(['a', 'b', 'c', 'a'])).toBe('a depends on b, which depends on c, which depends on a');
    expect(chainText(['a', 'a'])).toBe('a depends on itself');
  });
});
