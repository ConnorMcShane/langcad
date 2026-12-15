import { describe, expect, it } from 'vitest';
import { edgeOfSegment, faceOfTriangle, lastStartAtOrBefore, rangeOwner } from './range-lookup';

describe('range lookup', () => {
  // Runs: [0,3) [3,5) [5,9)
  const starts = [0, 3, 5];
  const counts = [3, 2, 4];

  it('finds the owner of every index in a run', () => {
    const owners = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => rangeOwner(starts, counts, i));
    expect(owners).toEqual([0, 0, 0, 1, 1, 2, 2, 2, 2]);
  });

  it('returns -1 past the last run and before the first', () => {
    expect(rangeOwner(starts, counts, 9)).toBe(-1);
    expect(rangeOwner(starts, counts, 100)).toBe(-1);
    expect(rangeOwner([5], [2], 4)).toBe(-1);
  });

  it('skips zero-length runs that share a start with the next run', () => {
    // Edge 1 owns no segments, and edge 2 starts at the same place.
    const s = [0, 3, 3];
    const c = [3, 0, 4];
    expect(rangeOwner(s, c, 3)).toBe(2);
    expect(rangeOwner(s, c, 6)).toBe(2);
    expect(rangeOwner(s, c, 2)).toBe(0);
  });

  it('handles an empty table', () => {
    expect(rangeOwner([], [], 0)).toBe(-1);
    expect(lastStartAtOrBefore([], 0)).toBe(-1);
  });

  it('maps triangles to faces and segments to edges with the named helpers', () => {
    expect(faceOfTriangle(starts, counts, 4)).toBe(1);
    expect(edgeOfSegment(starts, counts, 8)).toBe(2);
    expect(edgeOfSegment(starts, counts, 9)).toBe(-1);
  });
});
