import { describe, expect, it } from 'vitest';
import { positionBounds, rayBoundsEntry } from './pending-guard';

const box = { min: [0, 0, 0] as const, max: [10, 10, 10] as const };

describe('pending pick guard', () => {
  it('finds the bounds of a position array', () => {
    expect(positionBounds([1, 2, 3, -4, 5, 0])).toEqual({ min: [-4, 2, 0], max: [1, 5, 3] });
    expect(positionBounds([])).toBeNull();
  });

  it('reports where a ray enters the bounds', () => {
    expect(rayBoundsEntry(box, [-5, 5, 5], [1, 0, 0])).toBeCloseTo(5, 9);
  });

  it('misses when the ray passes beside the bounds', () => {
    expect(rayBoundsEntry(box, [-5, 20, 5], [1, 0, 0])).toBeNull();
  });

  it('enters at zero when the ray starts inside', () => {
    expect(rayBoundsEntry(box, [5, 5, 5], [0, 0, 1])).toBe(0);
  });

  it('misses when the bounds are behind the ray', () => {
    expect(rayBoundsEntry(box, [-5, 5, 5], [-1, 0, 0])).toBeNull();
  });
});
