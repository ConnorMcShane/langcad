/**
 * Affine transforms in the 3x4 row-major form the kernel and 3MF both use: twelve numbers, the 3x3 linear part row by
 * row, then the translation. A point is a row vector, so `mulAffine(a, b)` applies `a` first and then `b`.
 */
export type Affine = readonly number[];

export const IDENTITY_AFFINE: Affine = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

export function mulAffine(a: Affine, b: Affine): Affine {
  const row = (m: Affine, r: number): number[] => (r < 3 ? [m[4 * r]!, m[4 * r + 1]!, m[4 * r + 2]!, 0] : [m[9]!, m[10]!, m[11]!, 1]);
  const A = [0, 1, 2, 3].map((r) => row(a, r));
  const B = [0, 1, 2, 3].map((r) => row(b, r));
  const cell = (r: number, c: number): number => A[r]![0]! * B[0]![c]! + A[r]![1]! * B[1]![c]! + A[r]![2]! * B[2]![c]! + A[r]![3]! * B[3]![c]!;
  return [cell(0, 0), cell(0, 1), cell(0, 2), cell(1, 0), cell(1, 1), cell(1, 2), cell(2, 0), cell(2, 1), cell(2, 2), cell(3, 0), cell(3, 1), cell(3, 2)];
}
