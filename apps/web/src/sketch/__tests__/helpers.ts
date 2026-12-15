import type { SketchBatch, SketchEntity } from '../model/types';

/** Concatenates batches into one entity list, for checks that need the whole drawing. */
export function applyChain(batches: readonly SketchBatch[]): { entities: SketchEntity[] } {
  return { entities: batches.flatMap((b) => [...b.entities]) };
}
