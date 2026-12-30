// What was measured on a shape, or between two shapes, is remembered for as long as those shapes are there. A step that did not change
// gives the same body again, its body the same mesh, and its mesh the same `Solid`: after a change to one part, only what has to do
// with that part is measured again. Nothing has to be thrown away by hand, as a changed part is another shape.

import type { Solid } from './solid';

const facts = new WeakMap<Solid, WeakMap<Solid, Map<string, unknown>>>();
/** Two parts are looked at in many places when a joint moves them. Of a joint that is changed again and again, the old places are dropped. */
const MOST = 4000;

/** The answer to `work`, worked out once for these two shapes, in this order. `key` names the question with all that its answer hangs on. */
export function once<T>(a: Solid, b: Solid, key: string, work: () => T): T {
  let of = facts.get(a);
  if (!of) facts.set(a, (of = new WeakMap()));
  let known = of.get(b);
  if (!known) of.set(b, (known = new Map()));
  if (known.has(key)) return known.get(key) as T;
  const answer = work();
  if (known.size >= MOST) known.clear();
  known.set(key, answer);
  return answer;
}
