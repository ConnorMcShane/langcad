// The Measure tool's state: whether it is on, the picks (a face, an edge or a vertex of a shown body), and what the two
// picks relate by. Read-only: nothing here is part of the document, so it is never in the history or the saved file.
import { createStore } from 'zustand/vanilla';
import type { Readout, Relation, RawMeasure } from '@cad/document';

export type MeasureKind = 'face' | 'edge' | 'vertex';

export interface MeasurePick {
  /** Counts up with each pick, so a result that arrives late can tell it is no longer wanted. */
  readonly id: number;
  readonly kind: MeasureKind;
  readonly bodyId: string;
  /** The body's name, for the heading: "Face on Extrude 1". */
  readonly bodyName: string;
  readonly index: number;
  readonly status: 'loading' | 'ready' | 'error';
  readonly readouts: readonly Readout[];
  /** The kernel's exact geometry, kept to relate two picks. Null until ready. */
  readonly geometry: RawMeasure | null;
  readonly message: string | null;
}

export interface MeasureState {
  readonly active: boolean;
  readonly picks: readonly MeasurePick[];
  /** The distance or angle between the two picks, once both are ready and they have one. */
  readonly relation: Relation | null;
  /** Said when two picks are ready and have no distance or angle between them. */
  readonly relationMessage: string | null;
}

export const INITIAL_MEASURE: MeasureState = { active: false, picks: [], relation: null, relationMessage: null };

export const measureStore = createStore<MeasureState>(() => INITIAL_MEASURE);
