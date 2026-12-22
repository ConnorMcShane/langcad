import { describe, expect, it } from 'vitest';
import { setParameterLimits } from '../src/edit/commands';
import { sampleDocument } from '../src/testing/fixtures';
import { EditError } from '../src/core/diagnostics';

describe('parameter slider limits', () => {
  it('sets the limits and step of one parameter and changes nothing else', () => {
    const doc = sampleDocument();
    const next = setParameterLimits(doc, 'pD', { min: 1, max: 20, step: 0.5 });
    const p = next.parameters.find((x) => x.id === 'pD')!;
    expect([p.min, p.max, p.step]).toEqual([1, 20, 0.5]);
    expect(next.parameters.find((x) => x.id === 'pFR')).toEqual(doc.parameters.find((x) => x.id === 'pFR'));
  });

  it('an omitted field is cleared', () => {
    const doc = setParameterLimits(sampleDocument(), 'pD', { min: 1, max: 20, step: 0.5 });
    const cleared = setParameterLimits(doc, 'pD', { min: 2, max: 30 });
    const p = cleared.parameters.find((x) => x.id === 'pD')!;
    expect(p.min).toBe(2);
    expect(p.max).toBe(30);
    expect(p.step).toBeUndefined();
  });

  it('refuses a minimum not below the maximum, a step not above zero, and a value that is not a number', () => {
    const doc = sampleDocument();
    const code = (fn: () => unknown) => {
      try {
        fn();
        return 'none';
      } catch (e) {
        return e instanceof EditError ? e.code : 'other';
      }
    };
    expect(code(() => setParameterLimits(doc, 'pD', { min: 5, max: 5 }))).toBe('BAD_LIMIT');
    expect(code(() => setParameterLimits(doc, 'pD', { min: 1, max: 2, step: 0 }))).toBe('BAD_LIMIT');
    expect(code(() => setParameterLimits(doc, 'pD', { min: Number.NaN }))).toBe('BAD_LIMIT');
  });

  it('refuses an unknown parameter', () => {
    expect(() => setParameterLimits(sampleDocument(), 'nope', { min: 1, max: 2 })).toThrow(EditError);
  });
});
