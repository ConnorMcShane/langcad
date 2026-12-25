/**
 * Sketch model types. These mirror the sketch part of the document schema
 * (packages/document, schema/types.ts) structurally. Nothing is imported from
 * the document or solver packages; a later mission maps between them.
 */
import type { SketchPlaneFrame } from '../plane/frame';
import type { TopoRef } from '@cad/document';

export type Id = string;

export interface ScalarInput {
  /** An expression such as "40 mm" or "30 deg". */
  readonly expr: string;
}

export type PointRole = 'self' | 'start' | 'end' | 'center';

export interface PointSel {
  readonly entity: Id;
  readonly point: PointRole;
}

export type SketchEntity =
  | { readonly id: Id; readonly kind: 'point'; readonly x: number; readonly y: number; readonly construction?: boolean }
  | { readonly id: Id; readonly kind: 'line'; readonly start: Id; readonly end: Id; readonly construction?: boolean }
  | { readonly id: Id; readonly kind: 'circle'; readonly center: Id; readonly radius: number; readonly construction?: boolean }
  /** Counter-clockwise from start to end around center. */
  | { readonly id: Id; readonly kind: 'arc'; readonly center: Id; readonly start: Id; readonly end: Id; readonly construction?: boolean }
  | { readonly id: Id; readonly kind: 'spline'; readonly controlPoints: readonly Id[]; readonly construction?: boolean }
  /** P8-07. An ellipse about `center` (a point). Radii in mm; `rotation` in radians. Stored in SketchFeature.extraEntities. */
  | { readonly id: Id; readonly kind: 'ellipse'; readonly center: Id; readonly majorRadius: number; readonly minorRadius: number; readonly rotation: number; readonly construction?: boolean }
  | { readonly id: Id; readonly kind: 'text'; readonly anchor: Id; readonly value: string; readonly height: number; readonly font: string; readonly rotation: number; readonly align?: 'center' | 'right'; readonly construction?: boolean }
  /**
   * P4. A straight edge of a body copied into the sketch (ADR-015). `start` and `end` are point entities of this sketch, placed
   * where the edge projects; the document pins them on each build. `range` trims the projection along its source while
   * keeping the TopoRef. Stored in SketchFeature.extraEntities, never in entities.
   */
  | { readonly id: Id; readonly kind: 'projectedEdge'; readonly source: TopoRef; readonly start: Id; readonly end: Id; readonly range?: { readonly start: number; readonly end: number }; readonly construction?: boolean };

export type SketchEntityKind = SketchEntity['kind'];

/** The 18 constraint kinds of spec 6.3, with the same field names as the document schema. */
export type SketchConstraintKind =
  | { readonly kind: 'coincident'; readonly a: PointSel; readonly b: PointSel }
  | { readonly kind: 'horizontal'; readonly line: Id }
  | { readonly kind: 'vertical'; readonly line: Id }
  | { readonly kind: 'parallel'; readonly a: Id; readonly b: Id }
  | { readonly kind: 'perpendicular'; readonly a: Id; readonly b: Id }
  | { readonly kind: 'tangent'; readonly a: Id; readonly b: Id }
  | { readonly kind: 'equal'; readonly a: Id; readonly b: Id }
  | { readonly kind: 'concentric'; readonly a: Id; readonly b: Id }
  | { readonly kind: 'midpoint'; readonly point: PointSel; readonly line: Id }
  | { readonly kind: 'symmetric'; readonly a: PointSel; readonly b: PointSel; readonly about: Id | PointSel }
  | { readonly kind: 'collinear'; readonly a: Id; readonly b: Id }
  | { readonly kind: 'fixed'; readonly point: PointSel }
  | { readonly kind: 'distance'; readonly a: PointSel; readonly b: PointSel; readonly value: ScalarInput }
  | { readonly kind: 'horizontalDistance'; readonly a: PointSel; readonly b: PointSel; readonly value: ScalarInput }
  | { readonly kind: 'verticalDistance'; readonly a: PointSel; readonly b: PointSel; readonly value: ScalarInput }
  | { readonly kind: 'angle'; readonly a: Id; readonly b: Id; readonly value: ScalarInput }
  | { readonly kind: 'radius'; readonly entity: Id; readonly value: ScalarInput }
  | { readonly kind: 'diameter'; readonly entity: Id; readonly value: ScalarInput }
  /** P3-03: perpendicular distance from a point or a circle's centre to a line. */
  | { readonly kind: 'distanceToLine'; readonly a: PointSel; readonly line: Id; readonly value: ScalarInput }
  /** P3-03: distance between two parallel lines, from the start of `b` to `a`. */
  | { readonly kind: 'distanceBetweenLines'; readonly a: Id; readonly b: Id; readonly value: ScalarInput }
  /** P3-03: a point lies on a line, circle or arc. */
  | { readonly kind: 'pointOnCurve'; readonly point: PointSel; readonly curve: Id }
  /** ADR-013: one offset. Each pair is an original curve, its copy, and the side the copy is on; one distance for all. */
  | { readonly kind: 'offset'; readonly pairs: readonly OffsetPair[]; readonly value: ScalarInput };

export interface OffsetPair {
  readonly original: Id;
  readonly copy: Id;
  readonly side: 1 | -1;
}

export type SketchConstraintKindName = SketchConstraintKind['kind'];

export interface SketchConstraint {
  readonly id: Id;
  /** `false` keeps the constraint as a reference: it is shown but not sent to the solver. */
  readonly enabled: boolean;
  readonly constraint: SketchConstraintKind;
  /** P3-03b. Where a size's label sits, as an offset in sketch mm from its default place. Presentation only. */
  readonly labelOffset?: { readonly dx: number; readonly dy: number };
}

/**
 * A relation the drawing implied but the schema cannot yet express (point on
 * curve, point at origin). It is reported, not stored, until the schema grows.
 */
export interface DeferredConstraint {
  readonly kind: 'onEntity' | 'atOrigin';
  /** The point the relation is about, when it is a point entity. */
  readonly point: Id | null;
  /** The curve the point lies on, for onEntity. */
  readonly entity: Id | null;
}

/** Entities and constraints created by one tool commit. */
export interface SketchBatch {
  readonly entities: readonly SketchEntity[];
  readonly constraints: readonly SketchConstraint[];
  readonly deferred: readonly DeferredConstraint[];
  /**
   * The ids of the constraints that are automatic suggestions (what the pointer nearly met), not ones the user asked for.
   * The host asks the solver about these, and drops any that would be redundant or conflicting. Not stored in the document.
   */
  readonly suggested?: readonly Id[];
}

/**
 * One edit of existing geometry (trim, extend, and later fillet, offset, mirror). The host applies it as one step.
 * `removeIds` lists entities, points and constraints to take out first. An id listed there may come back in
 * `addEntities` or `addConstraints`: that is a replacement that keeps the id, so references to it stay valid.
 */
export interface SketchEdit {
  readonly removeIds: readonly Id[];
  readonly addEntities: readonly SketchEntity[];
  readonly addConstraints: readonly SketchConstraint[];
  /** Sizes the edit could not keep, for one sentence to the user. */
  readonly droppedSizes: readonly { readonly id: Id; readonly label: string }[];
}

/** What a tool hands to the host. */
export type SketchCommit =
  | { readonly kind: 'add'; readonly batch: SketchBatch }
  | { readonly kind: 'construction'; readonly ids: readonly Id[]; readonly value: boolean }
  /** Replaces the expression of an existing dimension. Used when a dimension is placed on geometry that already has one. */
  | { readonly kind: 'edit'; readonly id: Id; readonly expr: string }
  /** A modify operation on existing geometry, such as trim or extend. `label` names it in messages. */
  | { readonly kind: 'replace'; readonly edit: SketchEdit; readonly label: string };

/** Source of new ids. The host decides the id scheme; tools only ask for fresh ones. */
export interface IdSource {
  next(prefix: string): Id;
}

/** Deterministic id source for tests and the dev host: p1, l2, ... */
export function createIdSource(start = 1): IdSource {
  let n = start;
  return {
    next(prefix: string): Id {
      return `${prefix}${n++}`;
    },
  };
}

/** A sketch as the sketcher sees it: plane frame plus schema-shaped entities and constraints. */
export interface SketchDocumentView {
  readonly frame: SketchPlaneFrame;
  readonly entities: readonly SketchEntity[];
  readonly constraints: readonly SketchConstraint[];
}
