// Which offset planes are hidden in the view. Transient: a plane is shown until the user hides it, as sketches are. In an assembly the
// planes that sketches stand on are hidden until the user shows them: each part has some, and together they hide the parts.

import { createStore, type StoreApi } from 'zustand/vanilla';
import type { ModelDocument } from '@cad/document';
import type { Id } from '../sketch/model/types';

export interface PlaneVisibility {
  /** What the user said of a plane. Not in it: the rule below. */
  readonly said: ReadonlyMap<Id, 'shown' | 'hidden'>;
  set(id: Id, to: 'shown' | 'hidden'): void;
}

/** The planes that are not drawn now. */
export function hiddenPlanes(doc: ModelDocument, said: PlaneVisibility['said']): ReadonlySet<Id> {
  const helpers = new Set(doc.bodies.length > 1 ? doc.features.flatMap((f) => (f.kind === 'sketch' && f.plane.kind === 'referencePlane' ? [f.plane.featureId] : [])) : []);
  return new Set(doc.features.flatMap((f) => (f.kind === 'referencePlane' && (said.get(f.id) ?? (helpers.has(f.id) ? 'hidden' : 'shown')) === 'hidden' ? [f.id] : [])));
}

export const planeVisibility: StoreApi<PlaneVisibility> = createStore<PlaneVisibility>()((set, get) => ({
  said: new Map(),
  set: (id, to) => set({ said: new Map(get().said).set(id, to) }),
}));
