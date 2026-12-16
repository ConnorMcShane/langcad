// Which offset planes are hidden in the view. Transient: a plane is shown until the user hides it, as sketches are.

import { createStore, type StoreApi } from 'zustand/vanilla';
import type { Id } from '../sketch/model/types';

export interface PlaneVisibility {
  readonly hidden: ReadonlySet<Id>;
  toggle(id: Id): void;
}

export const planeVisibility: StoreApi<PlaneVisibility> = createStore<PlaneVisibility>()((set, get) => ({
  hidden: new Set<Id>(),
  toggle: (id) => {
    const next = new Set(get().hidden);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    set({ hidden: next });
  },
}));
