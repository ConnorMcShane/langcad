// Compares two shapes: how far they fill the same space, and whether one of them was only turned another way.

import { Solid, type V3 } from '@cad/engine';

export { Solid, type V3 };

const GRID = 72;

/**
 * How far two shapes are the same: the space they fill together divided by the space either fills. 1 is the same shape. Both are put
 * with their lowest corner in one place first, so where a model put its origin does not matter. How it is turned does.
 */
export function overlap(a: Solid, b: Solid, n = GRID): number {
  const box = [0, 1, 2].map((k) => Math.max(a.size[k]!, b.size[k]!) || 1) as unknown as V3;
  const x = a.grid(box, n);
  const y = b.grid(box, n);
  let both = 0;
  let either = 0;
  for (let i = 0; i < x.length; i++) {
    both += x[i]! & y[i]!;
    either += x[i]! | y[i]!;
  }
  return either === 0 ? 0 : both / either;
}

/** The 24 ways to stand a box on a table. */
export const TURNS: readonly (readonly V3[])[] = (() => {
  const out: V3[][] = [];
  for (const p of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
    for (let s = 0; s < 8; s++) {
      const m = p.map((axis, row) => [0, 1, 2].map((c) => (c === axis ? ((s >> row) & 1 ? -1 : 1) : 0)) as unknown as V3);
      const [a, b, c] = m as [V3, V3, V3];
      const det = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
      if (det === 1) out.push(m);
    }
  }
  return out;
})();

/** The best overlap over all ways to turn `a`. It tells "right part, wrong way up" from "wrong part". */
export function bestTurn(a: Solid, b: Solid): number {
  return Math.max(...TURNS.map((m) => overlap(a.turned(m), b, 32)));
}
