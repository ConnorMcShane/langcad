// The finished sketches the 3D view shows, and the region pick in progress (P3-08). Plain Zustand, no React: the viewport
// subscribes to it directly, and the feature tree and the dialog read and write the same state.

import { createStore, type StoreApi } from 'zustand/vanilla';
import type { Id } from '../sketch/model/types';
import type { ModellingState } from '../modelling/modelling-controller';
import { buildDisplaySketch, type DisplaySketch, type DisplayRegion } from './finished-sketch';
import { editorEntitiesOf } from '../modelling/sketch-parts';
import type { CurveTarget } from './curve-pick';

/** A region of a sketch chosen for a feature. Keys are the document's region keys. */
export interface ChosenRegion {
  readonly sketchId: Id;
  readonly key: string;
}

/**
 * The region pick: while a dialog that takes regions is open, clicks in the viewport toggle regions through `toggle`,
 * which the dialog registers, so the dialog stays the owner of its choice.
 */
export interface RegionPick {
  readonly active: boolean;
  readonly chosen: readonly ChosenRegion[];
  readonly toggle: ((sketchId: Id, key: string) => void) | null;
}

/**
 * The path pick (P7-02b): while a dialog takes a sweep path, a click on a sketch curve or a helix calls `toggle` with what
 * it hit. Off when `toggle` is null.
 */
export interface CurvePick {
  readonly active: boolean;
  readonly toggle: ((target: CurveTarget) => void) | null;
}

export interface Hover {
  readonly sketchId: Id;
  /** Null when a sketch row, not a region, is hovered. */
  readonly key: string | null;
}

export interface RegionsState {
  /** Every finished sketch, built from the committed document. */
  readonly sketches: readonly DisplaySketch[];
  /** Sketches a feature uses. They are not drawn: the solid covers them. */
  readonly used: ReadonlySet<Id>;
  /** Sketches the user hid from the view, with the row's eye button. */
  readonly hidden: ReadonlySet<Id>;
  /** Hover from the viewport, a region in a dialog, or a feature row. Drives the highlight. */
  readonly hover: Hover | null;
  /** The sketch whose row is selected, if any. */
  readonly selectedSketch: Id | null;
  readonly pick: RegionPick;
  readonly curvePick: CurvePick;
  toggleHidden(id: Id): void;
  setHover(h: Hover | null): void;
  setSelectedSketch(id: Id | null): void;
  setPick(p: Partial<RegionPick>): void;
  setCurvePick(p: CurvePick): void;
}

export type RegionsStore = StoreApi<RegionsState>;

export function createRegionsStore(): RegionsStore {
  return createStore<RegionsState>()((set) => ({
    sketches: [],
    used: new Set(),
    hidden: new Set(),
    hover: null,
    selectedSketch: null,
    pick: { active: false, chosen: [], toggle: null },
    curvePick: { active: false, toggle: null },
    toggleHidden: (id) =>
      set((s) => {
        const next = new Set(s.hidden);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return { hidden: next };
      }),
    setHover: (h) =>
      set((s) => (sameHover(s.hover, h) ? s : { hover: h })),
    setSelectedSketch: (id) => set((s) => (s.selectedSketch === id ? s : { selectedSketch: id })),
    setPick: (p) => set((s) => ({ pick: { ...s.pick, ...p } })),
    setCurvePick: (p) => set({ curvePick: p }),
  }));
}

function sameHover(a: Hover | null, b: Hover | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.sketchId === b.sketchId && a.key === b.key;
}

/** The region keys of a sketch's regions, for checking that a hover names a region that exists. */
export function regionOf(sketch: DisplaySketch, key: string): DisplayRegion | undefined {
  return sketch.regions.find((r) => r.key === key);
}

/** Per-sketch cache: a sketch is rebuilt only when its output or its entities change. */
interface Cached {
  readonly output: object;
  readonly entities: object;
  /** The stored extra entities (P8-07 ellipses) the display was built from; undefined when there are none. */
  readonly extra: object | undefined;
  readonly display: DisplaySketch;
}

/**
 * Keeps the regions store in step with a modelling store: finished sketches are built from the committed document, the
 * sketch being edited is left out (its own layer draws it), and sketches used by a feature are marked used. Returns a
 * disposer.
 */
export function followModelling(
  regions: RegionsStore,
  modelling: { store: StoreApi<ModellingState> },
  editing: () => Id | null,
): () => void {
  const cache = new Map<Id, Cached>();
  const build = (state: ModellingState) => {
    const exclude = editing();
    const used = new Set<Id>();
    for (const f of state.document.features) {
      if (f.kind === 'extrude' || f.kind === 'revolve') for (const p of f.profiles) used.add(p.sketchId);
    }
    const sketches: DisplaySketch[] = [];
    const seen = new Set<Id>();
    for (const f of state.document.features) {
      if (f.kind !== 'sketch' || f.id === exclude) continue;
      const output = state.sketches.get(f.id);
      if (!output) continue;
      seen.add(f.id);
      const hit = cache.get(f.id);
      // P8-07: the display sees the sketch's ellipses too, so the cache is keyed on the extra entities as well.
      if (hit && hit.output === output && hit.entities === f.entities && hit.extra === f.extraEntities) {
        sketches.push(hit.display);
        continue;
      }
      const display = buildDisplaySketch({ sketchId: f.id, name: f.name, entities: editorEntitiesOf(f), output });
      cache.set(f.id, { output, entities: f.entities, extra: f.extraEntities, display });
      sketches.push(display);
    }
    for (const id of [...cache.keys()]) if (!seen.has(id)) cache.delete(id);
    regions.setState({ sketches, used });
  };
  build(modelling.store.getState());
  const offModelling = modelling.store.subscribe((s) => build(s));
  // The sketch being edited changes without a document change, so the caller asks for a refresh then.
  refreshers.set(regions, () => build(modelling.store.getState()));
  return () => {
    offModelling();
    refreshers.delete(regions);
  };
}

const refreshers = new WeakMap<RegionsStore, () => void>();

/** Rebuilds the list from the document now, for example when the sketch being edited changes. */
export function refreshRegions(regions: RegionsStore): void {
  refreshers.get(regions)?.();
}
