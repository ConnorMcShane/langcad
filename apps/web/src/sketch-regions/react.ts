// React hooks over the regions store (P3-08). The store is plain Zustand; these only connect it to components.
import { useEffect } from 'react';
import { useStore } from 'zustand';
import type { Id } from '../sketch/model/types';
import { regionsStore } from './index';

/**
 * Registers a region list's choice and its toggle while the list is mounted. The viewport's clicks on regions call the
 * toggle with the sketch and region key. Unmounting turns the pick off.
 */
export function useRegionPick(chosen: readonly { sketchId: Id; key: string }[], toggle: (sketchId: Id, key: string) => void): void {
  useEffect(() => {
    regionsStore.getState().setPick({ active: true, chosen, toggle });
  });
  useEffect(() => () => regionsStore.getState().setPick({ active: false, chosen: [], toggle: null }), []);
}

export function useRegionsHover(): { sketchId: Id; key: string | null } | null {
  return useStore(regionsStore, (s) => s.hover);
}
