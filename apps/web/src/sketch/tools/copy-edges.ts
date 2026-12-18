/**
 * Copy edges (P4): the sketch tool that copies straight edges of a body into the sketch as copied lines (ADR-015). The tool
 * itself has no pointer stage: the controller asks the viewport which body edge was clicked, and the pick is judged here.
 * Pure: no React, no Three.js, no document regeneration. The document reads the copied edge again on every build.
 */
import type { Fingerprint } from '@cad/document';
import type { SelectionItem } from '../../model/selection';
import type { Anchor } from '../snap/types';
import type { SketchPlaneFrame } from '../plane/frame';
import { worldToPlane } from '../plane/frame';
import type { Vec2 } from '../geometry/vec2';
import type { NumericHud } from './numeric';
import { EMPTY_PREVIEW, type SketchPreview, type SketchTool, type ToolContext, type ToolEvent, type ToolKind, type ToolResult } from './types';

/** Two projected end points closer than this (mm) are one point: the edge is across the plane. */
const MIN_PROJECTED = 1e-6;

export const COPY_EDGE_HINT = 'Click a straight edge of a body to copy it into this sketch. Curved edges cannot be copied yet. Esc finishes.';

/** The verdict on a click in the view while the Copy edges tool is on. */
export type CopyPickVerdict =
  | { readonly ok: true; readonly bodyId: string; readonly index: number }
  | { readonly ok: false; readonly message: string };

/**
 * Accepts a picked body edge. Anything else is refused in plain words: a face, a vertex, a plane or nothing at all. An edge
 * that is curved is refused later, with the copy, because only the body's measured geometry says whether it is straight.
 */
export function acceptCopyPick(item: SelectionItem | null): CopyPickVerdict {
  if (!item) return { ok: false, message: 'Click the middle of a straight body edge. Nothing was under the pointer.' };
  if (item.kind === 'edge') return { ok: true, bodyId: item.bodyId, index: item.index };
  if (item.kind === 'vertex') return { ok: false, message: 'That is a corner. Click the middle of an edge to copy it.' };
  if (item.kind === 'face') return { ok: false, message: 'That is a face. Click an edge of the body to copy it.' };
  if (item.kind === 'body') return { ok: false, message: 'That is a whole body. Click an edge of it to copy the edge.' };
  return { ok: false, message: 'Only an edge of a body can be copied. Click an edge of a body.' };
}

export type CopyProjection =
  | { readonly ok: true; readonly start: Vec2; readonly end: Vec2 }
  | { readonly ok: false; readonly message: string };

/**
 * Projects a body edge onto the sketch plane, as the document does on each build: the edge runs from its centroid along its
 * direction, half its length each way. Refuses a curved edge, and an edge that runs across the plane and so has no line in it.
 */
export function projectCopiedEdge(fp: Fingerprint, frame: SketchPlaneFrame): CopyProjection {
  if (fp.geom !== 'line') return { ok: false, message: 'That edge is curved. Only straight edges can be copied yet.' };
  const axis = fp.axis;
  const length = fp.length;
  if (!axis || length === undefined || !(length > 0)) {
    return { ok: false, message: 'The direction or length of that edge is not known. Rebuild the model, then copy the edge again.' };
  }
  const n = Math.hypot(axis[0], axis[1], axis[2]);
  if (!(n > 0)) return { ok: false, message: 'The direction of that edge is not known. Rebuild the model, then copy the edge again.' };
  const d = [axis[0] / n, axis[1] / n, axis[2] / n] as const;
  const half = length / 2;
  const [cx, cy, cz] = fp.centroid;
  const start = worldToPlane(frame, [cx - half * d[0], cy - half * d[1], cz - half * d[2]]);
  const end = worldToPlane(frame, [cx + half * d[0], cy + half * d[1], cz + half * d[2]]);
  if (Math.hypot(end.x - start.x, end.y - start.y) < MIN_PROJECTED) {
    return { ok: false, message: 'That edge runs across the sketch plane, so it projects to a point. Copy an edge that lies in the plane or slants across it.' };
  }
  return { ok: true, start, end };
}

/** The Copy edges tool. It keeps no state of its own: picks are made by the controller and committed by the session. */
export class CopyEdgesTool implements SketchTool {
  readonly kind: ToolKind = 'copyEdges';

  constructor(_ctx: ToolContext) {}

  /** Escape and Enter leave the tool; the picks come from the controller, not from these events. */
  handle(event: ToolEvent): ToolResult {
    return event.type === 'escape' || event.type === 'finish' || event.type === 'enter' ? { cancelled: true } : {};
  }

  preview(): SketchPreview {
    return EMPTY_PREVIEW;
  }

  anchors(): readonly Anchor[] {
    return [];
  }

  hint(): string {
    return COPY_EDGE_HINT;
  }

  stage(): string {
    return 'Copy edges';
  }

  hud(): NumericHud | null {
    return null;
  }
}
