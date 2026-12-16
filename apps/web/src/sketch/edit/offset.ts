/**
 * Offset of one line: a new line parallel to it, at the typed distance, on the side the pointer is on. The new line is
 * linked to the original by two relations: parallel, and a distance between the two lines that is the one size the user
 * sees and edits. Its ends start at the original's ends moved across, but are not tied to them.
 */
import type { SketchConstraint, SketchEdit, SketchEntity, Id, IdSource } from '../model/types';
import type { ResolvedSketch } from '../geometry/resolve';
import type { Vec2 } from '../geometry/vec2';
import { dist } from '../geometry/vec2';

export function planLineOffset(sketch: ResolvedSketch, lineId: Id, pointer: Vec2, expr: string, mm: number, ids: IdSource): SketchEdit | { error: string } {
  const line = sketch.entities.get(lineId);
  if (!line || line.kind !== 'line') return { error: 'Pick a line to offset.' };
  const s = sketch.points.get(line.start);
  const e = sketch.points.get(line.end);
  if (!s || !e) return { error: 'This line has no end points, so it cannot be offset.' };
  const len = dist(s, e);
  if (len < 1e-6) return { error: 'This line has no length, so it has no side to offset to.' };
  if (!(mm > 0)) return { error: 'The distance must be more than zero.' };
  const n = { x: -(e.y - s.y) / len, y: (e.x - s.x) / len };
  const side = (pointer.x - s.x) * n.x + (pointer.y - s.y) * n.y >= 0 ? 1 : -1;
  const ox = side * n.x * mm;
  const oy = side * n.y * mm;
  const p1 = ids.next('p');
  const p2 = ids.next('p');
  const l = ids.next('l');
  const addEntities: SketchEntity[] = [
    { id: p1, kind: 'point', x: s.x + ox, y: s.y + oy },
    { id: p2, kind: 'point', x: e.x + ox, y: e.y + oy },
    { id: l, kind: 'line', start: p1, end: p2 },
  ];
  const addConstraints: SketchConstraint[] = [
    { id: ids.next('c'), enabled: true, constraint: { kind: 'parallel', a: lineId, b: l } },
    { id: ids.next('c'), enabled: true, constraint: { kind: 'distanceBetweenLines', a: lineId, b: l, value: { expr } } },
  ];
  return { removeIds: [], addEntities, addConstraints, droppedSizes: [] };
}

/** The offset line's two ends for a typed distance, for the preview. Null when the line cannot be offset. */
export function offsetEnds(sketch: ResolvedSketch, lineId: Id, pointer: Vec2, mm: number): { a: Vec2; b: Vec2 } | null {
  const line = sketch.entities.get(lineId);
  if (!line || line.kind !== 'line') return null;
  const s = sketch.points.get(line.start);
  const e = sketch.points.get(line.end);
  if (!s || !e) return null;
  const len = dist(s, e);
  if (len < 1e-6) return null;
  const n = { x: -(e.y - s.y) / len, y: (e.x - s.x) / len };
  const side = (pointer.x - s.x) * n.x + (pointer.y - s.y) * n.y >= 0 ? 1 : -1;
  return { a: { x: s.x + side * n.x * mm, y: s.y + side * n.y * mm }, b: { x: e.x + side * n.x * mm, y: e.y + side * n.y * mm } };
}
