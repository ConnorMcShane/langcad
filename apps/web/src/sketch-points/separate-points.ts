// The points of a sketch that a hole can drill at: the separate point entities, not the points that other entities are
// built from. A line's or an arc's end points and a circle's centre belong to that curve, so they are left out. Construction
// points are left out too. Pure: no React, no THREE.

import type { SketchEntity } from '../sketch/model/types';

/** Point entities that no other entity refers to, and that are not construction. In entity order. */
export function separatePoints<E extends SketchEntity>(entities: readonly E[]): (E & { kind: 'point' })[] {
  const used = new Set<string>();
  for (const e of entities) {
    if (e.kind === 'point') continue;
    for (const [key, value] of Object.entries(e as unknown as Record<string, unknown>)) {
      if (key === 'id' || key === 'kind') continue;
      if (typeof value === 'string') used.add(value);
      else if (Array.isArray(value)) for (const v of value) if (typeof v === 'string') used.add(v);
    }
  }
  return entities.filter((e): e is E & { kind: 'point' } => e.kind === 'point' && !e.construction && !used.has(e.id));
}
