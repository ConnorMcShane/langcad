/**
 * Contracts for the headless sketch tools. A tool is a state machine: it takes
 * pointer and key events, and returns an optional commit (a batch of entities
 * and constraints, or a construction toggle) and an optional error. It never
 * touches React, Three.js or the host.
 */
import type { Curve } from '../geometry/curves';
import type { ResolvedSketch } from '../geometry/resolve';
import type { Vec2 } from '../geometry/vec2';
import type { Anchor, SnapResult } from '../snap/types';
import type { IdSource, Id, SketchCommit, SketchConstraint } from '../model/types';
import type { NumericHud } from './numeric';
import type { SizeScope } from '@cad/document';

export type ToolKind =
  | 'point'
  | 'line'
  | 'polyline'
  | 'spline'
  | 'text'
  | 'rectangleCorner'
  | 'rectangleCentre'
  | 'rectangleRounded'
  | 'circleCentre'
  | 'ellipse'
  | 'circleThreePoint'
  | 'arcThreePoint'
  | 'arcCentre'
  | 'arcTangent'
  | 'slot'
  | 'polygon'
  | 'construction'
  | 'dimension'
  | 'coincident'
  | 'pointOnCurve'
  | 'horizontal'
  | 'vertical'
  | 'parallel'
  | 'perpendicular'
  | 'collinear'
  | 'tangent'
  | 'equal'
  | 'midpoint'
  | 'concentric'
  | 'symmetric'
  | 'fixed'
  | 'trim'
  | 'offset'
  | 'mirror'
  | 'patternLinear'
  | 'patternCircular'
  | 'extend'
  | 'fillet'
  | 'chamfer'
  | 'copyEdges';

/** One pointer position, already snapped by the engine. */
export interface PointerSample {
  /** Raw cursor position on the sketch plane. */
  readonly cursor: Vec2;
  /** Snapped position: equal to snap.point, kept here for readability. */
  readonly point: Vec2;
  readonly snap: SnapResult;
  /** Entity under the cursor (for the construction tool), or null. */
  readonly hitEntity: Id | null;
}

export type ToolEvent =
  | { readonly type: 'move'; readonly sample: PointerSample }
  | { readonly type: 'press'; readonly sample: PointerSample }
  /** Enter, or a double-click. Ends a chain without starting a new one. */
  | { readonly type: 'finish' }
  /** The pointer button released. Ends a drag that began with a press. */
  | { readonly type: 'release'; readonly sample: PointerSample }
  /** Escape: clears typed text first, then steps back one stage, then cancels the tool. */
  | { readonly type: 'escape' }
  /** Enter with the keyboard: commits typed values, or finishes when nothing is typed. */
  | { readonly type: 'enter' }
  | { readonly type: 'backspace' }
  | { readonly type: 'next' }
  | { readonly type: 'char'; readonly ch: string }
  /** The value box committed: the typed text, which is parsed by the tool. */
  | { readonly type: 'value'; readonly text: string };

export interface SketchPreview {
  readonly curves: readonly Curve[];
  readonly points: readonly Vec2[];
  readonly guides: readonly { readonly from: Vec2; readonly to: Vec2 }[];
  readonly labels: readonly { readonly at: Vec2; readonly text: string }[];
  /** Entity to highlight, for the construction tool. */
  readonly highlight: Id | null;
  /** Entities to draw emphasised: the ones picked so far and the one under the pointer. */
  readonly highlights?: readonly Id[];
  /** Positions the tool has picked, each marked with a larger point in the accent colour. */
  readonly marks?: readonly Vec2[];
  /** Pieces that will be removed by the tool: drawn in the removal colour, thick. */
  readonly removals?: readonly Curve[];
}

/** The value box a tool asks for after a dimension is placed. Null when no box is open. */
export interface ValueBoxView {
  /** Changes for each placement, so the box is only rebuilt when a new one opens. */
  readonly id: number;
  /** Sketch plane point the box opens at. */
  readonly at: Vec2;
  /** The measured value, as text, selected when the box opens. */
  readonly text: string;
  readonly unit: 'mm' | 'deg';
  /** The name of what is measured, for the box label. */
  readonly what: string;
  /** Set after a refused entry. */
  readonly error: string | null;
  /** The named values the box suggests while a name is typed. */
  readonly names?: readonly string[];
}

export interface ToolResult {
  readonly commit?: SketchCommit;
  /** The tool has nothing more to do and should be switched off. */
  readonly cancelled?: boolean;
  /** A visible error. Null or undefined clears the previous one. */
  readonly error?: string | null;
}

export interface ToolContext {
  readonly ids: IdSource;
  /** The current sketch geometry, read when a tool needs it (tangent arcs, construction toggles). */
  readonly sketch: () => ResolvedSketch;
  /** The sketch's constraints, read to refuse a relation that is already there. */
  readonly constraints?: () => readonly SketchConstraint[];
  /** The named values a size may read. Optional: without it a name in a size is refused. */
  readonly sizeScope?: () => SizeScope;
}

export interface SketchTool {
  readonly kind: ToolKind;
  handle(event: ToolEvent): ToolResult;
  preview(): SketchPreview;
  /** Points the snap engine should infer alignment and parallel lines from. */
  anchors(): readonly Anchor[];
  /** Live help text for the status bar: what the tool expects next. */
  hint(): string;
  /** Short name of the current stage, for the status bar and screen readers. */
  stage(): string;
  /** Typed-entry fields for the current stage, or null when the tool takes no numbers. */
  hud(): NumericHud | null;
  /** True when this key is typed into the tool's active field, rather than used as a tool shortcut. */
  acceptsChar?(ch: string): boolean;
  /** The value box to show, or null. Only the dimension tool has one. */
  valueBox?(): ValueBoxView | null;
  /**
   * Applies the selection as the tool's first picks, when the tool is chosen with
   * geometry already selected. Optional: tools that take no picks leave it out.
   */
  preselect?(ids: readonly Id[]): ToolResult;
}

export const EMPTY_PREVIEW: SketchPreview = { curves: [], points: [], guides: [], labels: [], highlight: null, highlights: [] };
