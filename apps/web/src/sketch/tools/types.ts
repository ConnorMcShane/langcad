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
import type { IdSource, Id, SketchCommit } from '../model/types';
import type { NumericHud } from './numeric';

export type ToolKind =
  | 'point'
  | 'line'
  | 'polyline'
  | 'rectangleCorner'
  | 'rectangleCentre'
  | 'circleCentre'
  | 'circleThreePoint'
  | 'arcThreePoint'
  | 'arcCentre'
  | 'arcTangent'
  | 'slot'
  | 'polygon'
  | 'construction';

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
  /** Escape: clears typed text first, then steps back one stage, then cancels the tool. */
  | { readonly type: 'escape' }
  /** Enter with the keyboard: commits typed values, or finishes when nothing is typed. */
  | { readonly type: 'enter' }
  | { readonly type: 'backspace' }
  | { readonly type: 'next' }
  | { readonly type: 'char'; readonly ch: string };

export interface SketchPreview {
  readonly curves: readonly Curve[];
  readonly points: readonly Vec2[];
  readonly guides: readonly { readonly from: Vec2; readonly to: Vec2 }[];
  readonly labels: readonly { readonly at: Vec2; readonly text: string }[];
  /** Entity to highlight, for the construction tool. */
  readonly highlight: Id | null;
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
}

export const EMPTY_PREVIEW: SketchPreview = { curves: [], points: [], guides: [], labels: [], highlight: null };
