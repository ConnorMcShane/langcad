// React hooks over the regions store (P3-08). The store is plain Zustand; these only connect it to components.
import { useEffect } from 'react';
import { useStore } from 'zustand';
import type { Id } from '../sketch/model/types';
import { regionsStore } from './index';
import type { CurveTarget } from './curve-pick';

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

/**
 * Turns on the path pick while the component is mounted and `toggle` is given: a click on a sketch curve or a helix in the
 * view calls it. Unmounting, or passing null, turns the pick off.
 */
export function useCurvePick(toggle: ((target: CurveTarget) => void) | null): void {
  useEffect(() => {
    regionsStore.getState().setCurvePick({ active: toggle !== null, toggle });
    return () => regionsStore.getState().setCurvePick({ active: false, toggle: null });
  }, [toggle]);
}
