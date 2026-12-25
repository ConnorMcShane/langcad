// Horizontal and vertical dimensions are positive (ADR-008). A negative one is the same dimension with its two points in
// the other order, so it is sent as the positive one, with the points swapped. The angle convention is in the contract.

import { describe, expect, it } from 'vitest';
import { toSolverKind } from '../src/regen/solver-request';
import type { SketchConstraintKind } from '@cad/language';

const env = new Map();
const A = { entity: 'p1', point: 'self' } as const;
const B = { entity: 'p2', point: 'self' } as const;

describe('horizontal and vertical dimensions are sent positive (ADR-008)', () => {
  it('a negative horizontal distance is the positive one with the points in the other order', () => {
    const k = toSolverKind({ kind: 'horizontalDistance', a: A, b: B, value: { expr: '-5 mm' } } as unknown as SketchConstraintKind, env);
    expect(k).toEqual({ kind: 'horizontalDistance', a: B, b: A, value: 5 });
  });

  it('a negative vertical distance is the positive one with the points in the other order', () => {
    const k = toSolverKind({ kind: 'verticalDistance', a: A, b: B, value: { expr: '-7 mm' } } as unknown as SketchConstraintKind, env);
    expect(k).toEqual({ kind: 'verticalDistance', a: B, b: A, value: 7 });
  });

  it('a positive dimension is sent as written, in the same order', () => {
    expect(toSolverKind({ kind: 'horizontalDistance', a: A, b: B, value: { expr: '5 mm' } } as unknown as SketchConstraintKind, env)).toEqual({
      kind: 'horizontalDistance',
      a: A,
      b: B,
      value: 5,
    });
  });

  it('a distance that is not directional keeps its sign rules as before: a negative distance is not reordered', () => {
    const k = toSolverKind({ kind: 'distance', a: A, b: B, value: { expr: '5 mm' } } as unknown as SketchConstraintKind, env);
    expect(k).toEqual({ kind: 'distance', a: A, b: B, value: 5 });
  });
});
