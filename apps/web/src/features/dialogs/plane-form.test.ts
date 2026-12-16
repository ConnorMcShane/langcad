import { describe, expect, it } from 'vitest';
import type { ReferencePlaneFeature } from '@cad/document';
import { baseChoices, baseKey, distanceExpr, readDistance } from './plane-form';

describe('distanceExpr and readDistance', () => {
  it('a flip is the negated expression, and reads back as the same text with the flip on', () => {
    expect(distanceExpr(' 20 mm ', false)).toBe('20 mm');
    expect(distanceExpr('20 mm', true)).toBe('-(20 mm)');
    expect(readDistance('-(20 mm)')).toEqual({ text: '20 mm', flip: true });
    expect(readDistance('gap * 2')).toEqual({ text: 'gap * 2', flip: false });
  });
  it('an expression that is only negated once in the middle is not read as a flip', () => {
    expect(readDistance('-(a) + (b)')).toEqual({ text: '-(a) + (b)', flip: false });
  });
});

describe('baseChoices', () => {
  const offset: ReferencePlaneFeature = {
    id: 'lift',
    name: 'Lift',
    kind: 'referencePlane',
    suppressed: false,
    spec: { method: 'offset', base: { kind: 'origin', plane: 'XY' }, distance: { expr: '20 mm' } },
  };
  it('offers the three origin planes, then the offset planes built before', () => {
    const choices = baseChoices([offset]);
    expect(choices.map((c) => c.label)).toEqual(['Top', 'Front', 'Right', 'Lift']);
    expect(choices[3]!.plane).toEqual({ kind: 'referencePlane', featureId: 'lift' });
  });
  it('a face is not in the list, and has no key', () => {
    expect(baseKey({ kind: 'origin', plane: 'XZ' })).toBe('origin:XZ');
    expect(baseKey({ kind: 'referencePlane', featureId: 'lift' })).toBe('ref:lift');
    expect(baseKey({ kind: 'face', target: 'blk', face: { key: 'k' } } as never)).toBeNull();
  });
});
