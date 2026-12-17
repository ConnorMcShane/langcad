/**
 * Snap types. Each snap reports the constraint it implies, so a tool can turn
 * "snapped to the midpoint of that line" into a midpoint constraint.
 */
import type { Id, PointRole } from '../model/types';
import type { Curve } from '../geometry/curves';
import type { Vec2 } from '../geometry/vec2';

export type SnapKind =
  | 'endpoint'
  | 'centre'
  | 'origin'
  | 'intersection'
  | 'midpoint'
  | 'quadrant'
  | 'tangent'
  | 'onCurve'
  | 'alignment'
  | 'parallel'
  | 'perpendicular'
  | 'continuation'
  | 'grid'
  | 'none';

/** A reference to a sketch point, as the schema addresses it. */
export interface PointRef {
  readonly entity: Id;
  readonly point: PointRole;
}

/**
 * A constraint a snap implies for the point it places. `onEntity` and `atOrigin`
 * have no schema kind yet; see the report for the mission that decides them.
 */
export type ImpliedConstraint =
  | { readonly kind: 'coincident'; readonly with: PointRef }
  | { readonly kind: 'onEntity'; readonly entity: Id }
  | { readonly kind: 'atOrigin' }
  | { readonly kind: 'midpoint'; readonly line: Id }
  | { readonly kind: 'horizontal' }
  | { readonly kind: 'vertical' }
  | { readonly kind: 'parallel'; readonly to: Id }
  | { readonly kind: 'perpendicular'; readonly to: Id }
  | { readonly kind: 'tangent'; readonly to: Id }
  | { readonly kind: 'collinear'; readonly to: Id };

export interface SnapResult {
  readonly kind: SnapKind;
  readonly point: Vec2;
  /** Lower is stronger. Used to pick between candidates inside the tolerance. */
  readonly priority: number;
  readonly implies: readonly ImpliedConstraint[];
  /** Dashed inference line from an anchor to the point, for alignment and parallel snaps. */
  readonly guide?: { readonly from: Vec2; readonly to: Vec2 };
  /** The entity (point, line or curve) the snap is attached to, for highlighting. */
  readonly entityIds: readonly Id[];
}

/** A point the tool is drawing from. `ref` is set when the anchor is an existing sketch point. */
export interface Anchor {
  readonly p: Vec2;
  readonly ref: PointRef | null;
}

export interface SnapPointItem {
  readonly id: Id;
  readonly role: PointRole;
  readonly p: Vec2;
  /** True when the point is the centre of a circle or arc. */
  readonly isCentre: boolean;
  readonly construction: boolean;
}

export interface SnapCurveItem {
  readonly entityId: Id;
  readonly curve: Curve;
  readonly construction: boolean;
  /** Set for lines: the two point refs, used for midpoint and alignment inference. */
  readonly ends?: readonly [PointRef, PointRef];
}

/** The sketch as the snap engine sees it. Built from resolved geometry, never from ids alone. */
export interface SnapScene {
  readonly points: readonly SnapPointItem[];
  readonly curves: readonly SnapCurveItem[];
}

export interface SnapSettings {
  readonly grid: number | null;
  /** Kinds that may be chosen. The default enables everything. */
  readonly enabled: ReadonlySet<SnapKind>;
}

export interface SnapQuery {
  readonly cursor: Vec2;
  /** Pixel tolerance converted to plane millimetres for the current zoom. */
  readonly tolerance: number;
  readonly scene: SnapScene;
  readonly anchors: readonly Anchor[];
  readonly settings: SnapSettings;
  /** True while the suppress modifier (Alt) is held. */
  readonly suppressed: boolean;
  /** True for a tool that draws lines: only those continue the end of a line or an arc. */
  readonly continuations?: boolean;
}
