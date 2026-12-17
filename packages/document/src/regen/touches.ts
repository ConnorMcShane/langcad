// Whether a boolean or a join changed a body, judged from the kernel's history. Shared by the pattern, mirror and combine
// steps, so the features module can use it without importing the pattern module.

import type { Bounds, HistoryMapping } from '../contracts/kernel';

/** True when a face of either input was split, merged or made by the operation. False: the inputs did not touch. */
export function touches(history: readonly HistoryMapping[]): boolean {
  return history.some((m) => m.from.kind === 'face' && (m.from.input === 0 || m.from.input === 1) && (m.relation === 'generated' || m.relation === 'modified') && m.to.length > 0);
}

/** How two bodies meet, judged from their bounding boxes (in mm). */
export type Contact = 'apart' | 'edge' | 'contact';

/** A gap or overlap smaller than this is a touch. */
const TOUCH_MM = 1e-4;

/**
 * 'apart': the boxes leave a gap, so nothing is shared. 'edge': the boxes meet only along an edge or at a point (at least two
 * axes have no overlap). 'contact': they share a face or some volume, or one lies inside the other.
 * The history cannot decide this for a tool inside the body or a face-to-face join, so the Combine step uses the boxes.
 */
export function contactOf(a: Bounds, b: Bounds): Contact {
  let flat = 0;
  for (const i of [0, 1, 2] as const) {
    const overlap = Math.min(a.max[i], b.max[i]) - Math.max(a.min[i], b.min[i]);
    if (overlap < -TOUCH_MM) return 'apart';
    if (overlap <= TOUCH_MM) flat++;
  }
  return flat >= 2 ? 'edge' : 'contact';
}
