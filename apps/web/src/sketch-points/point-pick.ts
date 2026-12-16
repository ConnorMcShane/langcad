// The sketch-point pick of a hole dialog (P4-02). Plain Zustand, no React: the viewport's point overlay subscribes to it,
// and the hole dialog registers its own toggle, so the dialog stays the owner of its choice. Mirrors the region pick
// (sketch-regions/regions-store.ts), but for the points of finished sketches.

import { createStore, type StoreApi } from 'zustand/vanilla';
import type { Id } from '../sketch/model/types';

/** A point of a finished sketch, by the sketch id and the point entity id. */
export interface PointRef {
  readonly sketchId: Id;
  readonly pointId: Id;
}

export interface PointPick {
  /** True while a dialog takes points. Only then are the points drawn and picked in the view. */
  readonly active: boolean;
  readonly chosen: readonly PointRef[];
  /** Called with the sketch and the point a click hit. The dialog decides what that means. */
  readonly toggle: ((sketchId: Id, pointId: Id) => void) | null;
}

export interface PointPickState {
  readonly pick: PointPick;
  /** The point under the pointer, or null. Drives the highlight only. */
  readonly hover: PointRef | null;
  setPick(p: Partial<PointPick>): void;
  setHover(h: PointRef | null): void;
}

export type PointPickStore = StoreApi<PointPickState>;

export function createPointPickStore(): PointPickStore {
  return createStore<PointPickState>()((set) => ({
    pick: { active: false, chosen: [], toggle: null },
    hover: null,
    setPick: (p) => set((s) => ({ pick: { ...s.pick, ...p } })),
    setHover: (h) =>
      set((s) => (s.hover === h || (s.hover && h && s.hover.sketchId === h.sketchId && s.hover.pointId === h.pointId) ? s : { hover: h })),
  }));
}

/** The app's point pick. The point overlay and the hole dialog share it. */
export const pointPickStore = createPointPickStore();

/** True when a point is in the chosen list. */
export function isChosen(chosen: readonly PointRef[], ref: PointRef): boolean {
  return chosen.some((c) => c.sketchId === ref.sketchId && c.pointId === ref.pointId);
}

/**
 * The point to take when a click lands on `candidates` (screen positions with their refs): the nearest one within
 * `radiusPx`. Pure, so the pick rule can be tested without a viewport.
 */
export function nearestPoint(candidates: readonly { ref: PointRef; x: number; y: number }[], x: number, y: number, radiusPx: number): PointRef | null {
  let best: PointRef | null = null;
  let bestD = radiusPx;
  for (const c of candidates) {
    const d = Math.hypot(c.x - x, c.y - y);
    if (d <= bestD) {
      bestD = d;
      best = c.ref;
    }
  }
  return best;
}
