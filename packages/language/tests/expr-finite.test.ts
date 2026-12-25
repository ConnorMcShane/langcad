import { describe, expect, it } from 'vitest';
import { evaluateQuantity, evaluateSource, LENGTH } from '../src/expr';
import { ExpressionError } from '../src/expr/ast';

const noNames = new Map();

function errorOf(fn: () => unknown): ExpressionError {
  try {
    fn();
  } catch (e) {
    if (e instanceof ExpressionError) return e;
    throw e;
  }
  throw new Error('expected an ExpressionError');
}

describe('expressions: non-finite results are refused', () => {
  it('a literal that overflows is NON_FINITE, with its span', () => {
    const err = errorOf(() => evaluateSource('1e400', noNames as never));
    expect(err.code).toBe('NON_FINITE');
    expect(err.span).toEqual({ start: 0, end: 5 });
  });

  it('an overflowing product is NON_FINITE, not Infinity', () => {
    const err = errorOf(() => evaluateQuantity('1e200 * 1e200 mm', noNames as never, LENGTH));
    expect(err.code).toBe('NON_FINITE');
  });

  it('a negated overflow is NON_FINITE too', () => {
    const err = errorOf(() => evaluateSource('-1e400', noNames as never));
    expect(err.code).toBe('NON_FINITE');
  });

  it('ordinary finite values still evaluate', () => {
    expect(evaluateQuantity('2.5e3 mm', noNames as never, LENGTH)).toMatchObject({ value: 2500 });
  });
});
