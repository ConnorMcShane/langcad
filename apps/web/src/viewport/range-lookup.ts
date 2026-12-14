/**
 * Range lookup: maps a display index (a triangle or a segment) to the owning
 * topology item (a face or an edge). Each item owns a run [start, start + count).
 * Runs are sorted by start and do not overlap, so a binary search finds the
 * last run that starts at or before the index, then checks that it contains it.
 */

/** Index of the last run whose start is at or before `value`, or -1. Starts must be non-decreasing. */
export function lastStartAtOrBefore(starts: ArrayLike<number>, value: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (starts[mid]! <= value) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/**
 * The run that contains `value`, as an item index, or -1. Zero-length runs
 * are skipped because they contain nothing, even when they share a start with
 * the run after them.
 */
export function rangeOwner(starts: ArrayLike<number>, counts: ArrayLike<number>, value: number): number {
  const i = lastStartAtOrBefore(starts, value);
  if (i < 0) return -1;
  // Walk back over zero-length runs that share this start. There are few, so the walk is short.
  let j = i;
  while (j >= 0) {
    if (value < starts[j]! + counts[j]! && counts[j]! > 0) return j;
    if (starts[j]! < value) return -1;
    j--;
  }
  return -1;
}

/** Face owner of a triangle, given each face's first triangle and triangle count. */
export function faceOfTriangle(
  faceFirstTriangle: ArrayLike<number>,
  faceTriangleCount: ArrayLike<number>,
  triangle: number,
): number {
  return rangeOwner(faceFirstTriangle, faceTriangleCount, triangle);
}

/** Edge owner of a segment, given each edge's first segment and segment count. */
export function edgeOfSegment(
  edgeFirstSegment: ArrayLike<number>,
  edgeSegmentCount: ArrayLike<number>,
  segment: number,
): number {
  return rangeOwner(edgeFirstSegment, edgeSegmentCount, segment);
}
