/**
 * Where a part of a STEP assembly stands: a 3x4 matrix, row by row, with the translation at the end of each row. This is
 * OCCT's layout. A 3MF file writes its matrices in another one (see affine.ts), so the two must not be mixed.
 */
export type Placement = readonly number[];

export const IDENTITY_PLACEMENT: Placement = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

/** The placement of something that stands at `inner` inside an assembly that itself stands at `outer`. */
export function composePlacements(outer: Placement, inner: Placement): Placement {
  const cell = (r: number, c: number): number =>
    outer[4 * r]! * inner[c]! + outer[4 * r + 1]! * inner[4 + c]! + outer[4 * r + 2]! * inner[8 + c]! + (c === 3 ? outer[4 * r + 3]! : 0);
  return [0, 1, 2].flatMap((r) => [0, 1, 2, 3].map((c) => cell(r, c)));
}
