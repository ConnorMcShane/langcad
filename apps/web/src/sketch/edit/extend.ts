/**
 * Extend: lengthens the end of a line or arc nearest the pick, up to the next curve that it meets. The end that moves is
 * the one nearest the pick. Pure.
 */
import type { Id, IdSource } from '../model/types';
import type { ResolvedSketch } from '../geometry/resolve';
import type { ArcCurve, LineCurve } from '../geometry/curves';
import type { Vec2 } from '../geometry/vec2';
import { extendHit, extendedCurve, extensionPiece, nearestEnd, type ExtendHit, type EndSide } from './cut';
import { buildEdit, type EditModel, type EditOutcome } from './rebuild';

/** The added part of an extension, for the preview: the piece and where it ends. */
export interface ExtendPreview {
  readonly piece: LineCurve | ArcCurve;
  readonly hit: Vec2;
  readonly side: EndSide;
}

function target(sketch: ResolvedSketch, entityId: Id, at: Vec2): { curve: LineCurve | ArcCurve; side: EndSide; hit: ExtendHit | null } | string {
  const rc = sketch.curveById.get(entityId);
  if (!rc) return 'Extend works on lines and arcs.';
  const curve = rc.curve;
  if (curve.kind === 'circle') return 'A circle has no end to extend. Pick a line or an arc.';
  const side = nearestEnd(curve, at);
  const others = sketch.curves.filter((c) => c.entityId !== entityId).map((c) => c.curve);
  return { curve, side, hit: extendHit(curve, side, others) };
}

/** The extension a pick would make, for the preview. Null when the pick is not on an extendable curve or nothing lies ahead. */
export function extendPreview(sketch: ResolvedSketch, entityId: Id, at: Vec2): ExtendPreview | null {
  const t = target(sketch, entityId, at);
  if (typeof t === 'string' || !t.hit) return null;
  return { piece: extensionPiece(t.curve, t.side, t.hit), hit: t.hit.point, side: t.side };
}

export function planExtend(sketch: ResolvedSketch, model: EditModel, entityId: Id, at: Vec2, ids: IdSource): EditOutcome {
  const t = target(sketch, entityId, at);
  if (typeof t === 'string') return { error: t };
  if (!t.hit) return { error: 'Nothing lies beyond that end to extend to.' };
  const whole = extendedCurve(t.curve, t.side, t.hit);
  if (whole.kind === 'arc' && whole.sweep >= Math.PI * 2 - 1e-6) return { error: 'Extending that arc would close it into a full circle.' };
  return buildEdit(
    model,
    [{ id: entityId, pieces: [{ curve: whole, keepStart: t.side !== 'start', keepEnd: t.side !== 'end' }] }],
    ids,
  );
}
