/**
 * Trim: removes the piece of a line, arc or circle under each pick, cut at the crossings with the other curves. A
 * curve with no crossing goes whole, and a circle needs two crossings to leave anything. Pure.
 */
import type { Id, IdSource } from '../model/types';
import type { ResolvedSketch } from '../geometry/resolve';
import type { Curve } from '../geometry/curves';
import type { Vec2 } from '../geometry/vec2';
import { crossingParams, nearestPiece, pieceCurve, splitCurve } from './cut';
import { buildEdit, type EditModel, type EditOutcome, type EditReplacement } from './rebuild';

/** A point on a curve that the user chose to remove the piece under. */
export interface TrimPick {
  readonly entityId: Id;
  readonly at: Vec2;
}

/** The entities to cut at: every other line, arc and circle in the sketch. */
function cutters(sketch: ResolvedSketch, id: Id): Curve[] {
  return sketch.curves.filter((c) => c.entityId !== id).map((c) => c.curve);
}

/** The piece a pick would remove from one curve: the whole curve when nothing cuts it, else the piece under the pick. */
export function trimPiece(sketch: ResolvedSketch, entityId: Id, at: Vec2): Curve | null {
  const curve = sketch.curveById.get(entityId)?.curve;
  if (!curve) return null;
  const cuts = crossingParams(curve, cutters(sketch, entityId));
  if (curve.kind === 'circle' && cuts.length < 2) return curve;
  const pieces = splitCurve(curve, cuts);
  const i = nearestPiece(curve, pieces, at);
  if (i < 0) return null;
  const iv = pieces[i]!;
  return pieceCurve(curve, iv.from, iv.to);
}

/** Removes the pieces under the picks. Picks on one curve are removed together; the result is one edit. */
export function planTrim(sketch: ResolvedSketch, model: EditModel, picks: readonly TrimPick[], ids: IdSource): EditOutcome {
  if (picks.length === 0) return { error: 'Nothing to trim. Point at a piece of a line, arc or circle.' };
  const byEntity = new Map<Id, Vec2[]>();
  for (const p of picks) {
    const list = byEntity.get(p.entityId) ?? [];
    list.push(p.at);
    byEntity.set(p.entityId, list);
  }
  const replacements: EditReplacement[] = [];
  for (const [id, ats] of byEntity) {
    const curve = sketch.curveById.get(id)?.curve;
    if (!curve) return { error: 'That entity cannot be trimmed.' };
    const cuts = crossingParams(curve, cutters(sketch, id));
    if (curve.kind === 'circle' && cuts.length < 2) {
      replacements.push({ id, pieces: [] });
      continue;
    }
    const pieces = splitCurve(curve, cuts);
    const removed = new Set<number>();
    for (const at of ats) {
      const i = nearestPiece(curve, pieces, at);
      if (i >= 0) removed.add(i);
    }
    const kept = pieces.filter((_, i) => !removed.has(i));
    replacements.push({
      id,
      pieces: kept.map((iv) => ({ curve: pieceCurve(curve, iv.from, iv.to), keepStart: iv.keepStart, keepEnd: iv.keepEnd })),
    });
  }
  return buildEdit(model, replacements, ids);
}

