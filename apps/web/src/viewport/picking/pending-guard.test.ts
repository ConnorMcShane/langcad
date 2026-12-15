import { describe, expect, it, vi } from 'vitest';
import { pickIndexDeadline, positionBounds, rayBoundsEntry } from './pending-guard';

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

describe('pick index deadline', () => {
  it('expires a pick index that is still pending at the limit', () => {
    vi.useFakeTimers();
    try {
      const onExpire = vi.fn();
      pickIndexDeadline(1000, () => true, onExpire);
      vi.advanceTimersByTime(999);
      expect(onExpire).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(onExpire).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does nothing when the index became ready in time', () => {
    vi.useFakeTimers();
    try {
      const onExpire = vi.fn();
      pickIndexDeadline(1000, () => false, onExpire);
      vi.advanceTimersByTime(5000);
      expect(onExpire).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('can be cancelled', () => {
    vi.useFakeTimers();
    try {
      const onExpire = vi.fn();
      const cancel = pickIndexDeadline(1000, () => true, onExpire);
      cancel();
      vi.advanceTimersByTime(5000);
      expect(onExpire).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
