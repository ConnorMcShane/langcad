/**
 * Interfaces for the sketch operations that come after this mission: trim,
 * extend, sketch fillet and offset (spec 6.2). They are declared here so the
 * host and the tool layer can agree on their shape. Nothing in the app
 * implements them yet, and no toolbar button exposes them.
 */
import type { Id, SketchBatch, SketchEntity } from '../model/types';
import type { Vec2 } from '../geometry/vec2';

/** Trim removes the part of a curve nearest the pointer, between the nearest intersections. */
export interface TrimRequest {
  readonly entityId: Id;
  readonly pick: Vec2;
}

/** Extend lengthens the end of a curve nearest the pointer up to the next boundary. */
export interface ExtendRequest {
  readonly entityId: Id;
  readonly pick: Vec2;
}

/** Fillet joins two curves with a tangent arc of the given radius. */
export interface FilletRequest {
  readonly entityA: Id;
  readonly entityB: Id;
  readonly radius: number;
}

/** Offset makes parallel copies of curves at a distance, keeping them associated. */
export interface OffsetRequest {
  readonly entityIds: readonly Id[];
  readonly distance: number;
  readonly side: Vec2;
}

/**
 * A later mission provides one implementation of this per operation. Each one
 * returns the entity edits it needs, so the host applies them as one undo step.
 */
export interface SketchEdit {
  readonly removeEntities: readonly Id[];
  readonly addEntities: readonly SketchEntity[];
  readonly batch: SketchBatch | null;
}

export interface PlannedSketchOperations {
  trim(request: TrimRequest): SketchEdit | { error: string };
  extend(request: ExtendRequest): SketchEdit | { error: string };
  fillet(request: FilletRequest): SketchEdit | { error: string };
  offset(request: OffsetRequest): SketchEdit | { error: string };
}
