/**
 * Snap and inference engine. Pure: a query in, one snap result out.
 *
 * Every candidate lies inside the pixel tolerance (converted to mm by the caller).
 * Among candidates, the lowest priority number wins; ties go to the nearest
 * candidate. The order, strongest first:
 *
 *   endpoint 10, centre 11, origin 12, intersection 20, midpoint 30,
 *   quadrant 35, tangent 45, continuation 46, on-curve 50, alignment 60,
 *   parallel and perpendicular 62-63, grid 80.
 *
 * Holding the suppress modifier (Alt) returns the raw cursor position.
 */
import { arcContains, arcEnd, arcStart, closestOnCurve, curveIntersections, distanceToCurve, tangentPointsFrom } from '../geometry/curves';
import { angleOf, dist, lerp2, perp, polar, projectOnLine, unit, sub, type Vec2 } from '../geometry/vec2';
import type { SnapCurveItem, SnapKind, SnapQuery, SnapResult, ImpliedConstraint, Anchor, SnapScene, PointRef } from './types';
import { MIN_LENGTH } from '../tools/tolerances';
import type { Id } from '../model/types';

export const SNAP_PRIORITY: Readonly<Record<SnapKind, number>> = {
  endpoint: 10,
  centre: 11,
  origin: 12,
  intersection: 20,
  midpoint: 30,
  quadrant: 35,
  tangent: 45,
  continuation: 46,
  onCurve: 50,
  alignment: 60,
  parallel: 62,
  perpendicular: 63,
  grid: 80,
  none: 100,
};

export const SNAP_LABELS: Readonly<Record<SnapKind, string>> = {
  endpoint: 'Endpoint',
  centre: 'Centre',
  origin: 'Origin',
  intersection: 'Intersection',
  midpoint: 'Midpoint',
  quadrant: 'Quadrant',
  tangent: 'Tangent',
  continuation: 'Continue',
  onCurve: 'On curve',
  alignment: 'Alignment',
  parallel: 'Parallel',
  perpendicular: 'Perpendicular',
  grid: 'Grid',
  none: 'Free',
};

/** The words for the relations a snap would add, for the label at the pointer: "Horizontal", "Coincident + Midpoint". */
export const RELATION_WORDS: Readonly<Record<ImpliedConstraint['kind'], string | null>> = {
  coincident: 'Coincident',
  onEntity: 'On curve',
  atOrigin: 'Origin',
  midpoint: 'Midpoint',
  horizontal: 'Horizontal',
  vertical: 'Vertical',
  parallel: 'Parallel',
  perpendicular: 'Perpendicular',
  tangent: 'Tangent',
  collinear: 'Collinear',
};

/** The words for what a snap adds, or null when it adds no relation. */
export function relationWords(implies: readonly ImpliedConstraint[]): string | null {
  const words = [...new Set(implies.map((i) => RELATION_WORDS[i.kind]).filter((w): w is string => w !== null))];
  return words.length ? words.join(' + ') : null;
}

/** The result for a free cursor position. */
export function freeSnap(cursor: Vec2): SnapResult {
  return { kind: 'none', point: cursor, priority: SNAP_PRIORITY.none, implies: [], entityIds: [] };
}

function make(kind: SnapKind, point: Vec2, implies: ImpliedConstraint[], entityIds: string[], guide?: { from: Vec2; to: Vec2 }): SnapResult {
  return guide
    ? { kind, point, priority: SNAP_PRIORITY[kind], implies, entityIds, guide }
    : { kind, point, priority: SNAP_PRIORITY[kind], implies, entityIds };
}

const SELF = (id: string): PointRef => ({ entity: id, point: 'self' });

export function endpointCandidates(scene: SnapScene, cursor: Vec2, tol: number): SnapResult[] {
  const out: SnapResult[] = [];
  for (const p of scene.points) {
    if (p.isCentre || dist(p.p, cursor) > tol) continue;
    out.push(make('endpoint', p.p, [{ kind: 'coincident', with: SELF(p.id) }], [p.id]));
  }
  return out;
}

export function centreCandidates(scene: SnapScene, cursor: Vec2, tol: number): SnapResult[] {
  const out: SnapResult[] = [];
  for (const p of scene.points) {
    if (!p.isCentre || dist(p.p, cursor) > tol) continue;
    out.push(make('centre', p.p, [{ kind: 'coincident', with: SELF(p.id) }], [p.id]));
  }
  return out;
}

export function originCandidates(cursor: Vec2, tol: number): SnapResult[] {
  const origin = { x: 0, y: 0 };
  return dist(origin, cursor) <= tol ? [make('origin', origin, [{ kind: 'atOrigin' }], [])] : [];
}

/** Intersections between curves that both pass within tolerance of the cursor. */
export function intersectionCandidates(scene: SnapScene, cursor: Vec2, tol: number): SnapResult[] {
  const near = scene.curves.filter((c) => distanceToCurve(c.curve, cursor) <= tol);
  const out: SnapResult[] = [];
  for (let i = 0; i < near.length; i++) {
    for (let j = i + 1; j < near.length; j++) {
      const a = near[i]!;
      const b = near[j]!;
      for (const p of curveIntersections(a.curve, b.curve)) {
        if (dist(p, cursor) > tol) continue;
        out.push(
          make(
            'intersection',
            p,
            [
              { kind: 'onEntity', entity: a.entityId },
              { kind: 'onEntity', entity: b.entityId },
            ],
            [a.entityId, b.entityId],
          ),
        );
      }
    }
  }
  return out;
}

export function midpointCandidates(scene: SnapScene, cursor: Vec2, tol: number): SnapResult[] {
  const out: SnapResult[] = [];
  for (const c of scene.curves) {
    if (c.curve.kind !== 'line') continue;
    const mid = lerp2(c.curve.a, c.curve.b, 0.5);
    if (dist(mid, cursor) <= tol) out.push(make('midpoint', mid, [{ kind: 'midpoint', line: c.entityId }], [c.entityId]));
  }
  return out;
}

/** Quadrant points (0, 90, 180, 270 degrees) of circles and of arcs whose sweep contains them. */
export function quadrantCandidates(scene: SnapScene, cursor: Vec2, tol: number): SnapResult[] {
  const out: SnapResult[] = [];
  for (const c of scene.curves) {
    const cv = c.curve;
    if (cv.kind === 'line') continue;
    for (let k = 0; k < 4; k++) {
      const angle = (k * Math.PI) / 2;
      if (cv.kind === 'arc' && !arcContains(cv, angle)) continue;
      const p = polar(cv.c, cv.r, angle);
      if (dist(p, cursor) <= tol) out.push(make('quadrant', p, [{ kind: 'onEntity', entity: c.entityId }], [c.entityId]));
    }
  }
  return out;
}

/** Tangent points on circles and arcs, seen from each anchor. Each implies tangency to the curve. */
export function tangentCandidates(scene: SnapScene, anchors: readonly Anchor[], cursor: Vec2, tol: number): SnapResult[] {
  const out: SnapResult[] = [];
  for (const anchor of anchors) {
    for (const c of scene.curves) {
      const cv = c.curve;
      if (cv.kind === 'line') continue;
      for (const t of tangentPointsFrom(anchor.p, cv.c, cv.r)) {
        if (cv.kind === 'arc' && !arcContains(cv, angleOf(sub(t, cv.c)))) continue;
        if (dist(t, cursor) <= tol) {
          out.push(make('tangent', t, [{ kind: 'tangent', to: c.entityId }], [c.entityId], { from: anchor.p, to: t }));
        }
      }
    }
  }
  return out;
}

export function onCurveCandidates(scene: SnapScene, cursor: Vec2, tol: number): SnapResult[] {
  const out: SnapResult[] = [];
  for (const c of scene.curves) {
    const p = closestOnCurve(c.curve, cursor);
    if (dist(p, cursor) <= tol) out.push(make('onCurve', p, [{ kind: 'onEntity', entity: c.entityId }], [c.entityId]));
  }
  return out;
}

/**
 * Horizontal and vertical alignment with anchors and sketch points. When both
 * axes align, the snap is their intersection and reports both constraints.
 */
export function alignmentCandidates(scene: SnapScene, anchors: readonly Anchor[], cursor: Vec2, tol: number): SnapResult[] {
  // `anchor` is set when the source is the tool's own start point. Only that source can
  // make a segment horizontal or vertical, because the segment runs from it.
  const sources: { p: Vec2; id: string | null; anchor: boolean }[] = [
    ...anchors.map((a) => ({ p: a.p, id: a.ref?.entity ?? null, anchor: true })),
    ...scene.points.map((p) => ({ p: p.p, id: p.id, anchor: false })),
  ];
  let bestH: { y: number; from: (typeof sources)[number]; d: number } | null = null;
  let bestV: { x: number; from: (typeof sources)[number]; d: number } | null = null;
  for (const s of sources) {
    const dy = Math.abs(s.p.y - cursor.y);
    if (dy <= tol && (!bestH || dy < bestH.d)) bestH = { y: s.p.y, from: s, d: dy };
    const dx = Math.abs(s.p.x - cursor.x);
    if (dx <= tol && (!bestV || dx < bestV.d)) bestV = { x: s.p.x, from: s, d: dx };
  }
  if (!bestH && !bestV) return [];
  const point = { x: bestV ? bestV.x : cursor.x, y: bestH ? bestH.y : cursor.y };
  const implies: ImpliedConstraint[] = [];
  if (bestH?.from.anchor) implies.push({ kind: 'horizontal' });
  if (bestV?.from.anchor) implies.push({ kind: 'vertical' });
  const from = (bestH?.from ?? bestV?.from)!.p;
  const ids = [bestH?.from.id, bestV?.from.id].filter((x): x is string => typeof x === 'string');
  return [make('alignment', point, implies, ids, { from, to: point })];
}

/** Lines through each anchor parallel or perpendicular to an existing line. */
export function directionCandidates(scene: SnapScene, anchors: readonly Anchor[], cursor: Vec2, tol: number): SnapResult[] {
  const out: SnapResult[] = [];
  for (const anchor of anchors) {
    for (const c of scene.curves) {
      if (c.curve.kind !== 'line') continue;
      const d = unit(sub(c.curve.b, c.curve.a));
      if (d.x === 0 && d.y === 0) continue;
      out.push(...directionAlong(anchor.p, d, c, cursor, tol, 'parallel'));
      out.push(...directionAlong(anchor.p, perp(d), c, cursor, tol, 'perpendicular'));
    }
  }
  return out;
}

function directionAlong(
  from: Vec2,
  dir: Vec2,
  line: SnapCurveItem,
  cursor: Vec2,
  tol: number,
  kind: 'parallel' | 'perpendicular',
): SnapResult[] {
  const through = projectOnLine(cursor, from, { x: from.x + dir.x, y: from.y + dir.y });
  if (dist(through, cursor) > tol) return [];
  const reach = dist(through, from);
  // A point at the anchor itself is not a direction.
  if (reach < tol) return [];
  return [make(kind, through, [{ kind, to: line.entityId }], [line.entityId], { from, to: through })];
}

/**
 * Continuing a line from the end of a line or an arc. A line that starts at the end of a line continues it (collinear);
 * one that starts at the end of an arc leaves it tangent. The pointer snaps to the ray the line would follow.
 */
export function continuationCandidates(scene: SnapScene, anchors: readonly Anchor[], cursor: Vec2, tol: number): SnapResult[] {
  const out: SnapResult[] = [];
  const same = (p: Vec2, q: Vec2) => dist(p, q) < 1e-4;
  for (const anchor of anchors) {
    for (const c of scene.curves) {
      const cv = c.curve;
      if (cv.kind === 'line') {
        if (same(anchor.p, cv.b)) out.push(...alongRay(anchor.p, sub(cv.b, cv.a), cursor, tol, { kind: 'collinear', to: c.entityId }, c.entityId));
        if (same(anchor.p, cv.a)) out.push(...alongRay(anchor.p, sub(cv.a, cv.b), cursor, tol, { kind: 'collinear', to: c.entityId }, c.entityId));
      } else if (cv.kind === 'arc') {
        // Counter-clockwise travel: the tangent at an end is the radius turned by a quarter turn, and at a start it runs back.
        const ccw = (p: Vec2) => ({ x: -(p.y - cv.c.y), y: p.x - cv.c.x });
        const end = arcEnd(cv);
        const start = arcStart(cv);
        if (same(anchor.p, end)) out.push(...alongRay(anchor.p, ccw(end), cursor, tol, { kind: 'tangent', to: c.entityId }, c.entityId));
        if (same(anchor.p, start)) {
          const back = ccw(start);
          out.push(...alongRay(anchor.p, { x: -back.x, y: -back.y }, cursor, tol, { kind: 'tangent', to: c.entityId }, c.entityId));
        }
      }
    }
  }
  return out;
}

function alongRay(from: Vec2, dir: Vec2, cursor: Vec2, tol: number, implied: ImpliedConstraint, entityId: Id): SnapResult[] {
  const len = Math.hypot(dir.x, dir.y);
  if (len < 1e-12) return [];
  const u = { x: dir.x / len, y: dir.y / len };
  const t = (cursor.x - from.x) * u.x + (cursor.y - from.y) * u.y;
  if (t <= MIN_LENGTH) return [];
  const through = { x: from.x + u.x * t, y: from.y + u.y * t };
  if (dist(through, cursor) > tol) return [];
  return [make('continuation', through, [implied], [entityId], { from, to: through })];
}

/** Snap to a grid node. The reach is at least a quarter of the grid pitch, so the grid pulls the cursor in. */
export function gridCandidates(cursor: Vec2, grid: number, tol: number): SnapResult[] {
  const reach = Math.max(tol, grid * 0.3);
  const p = { x: Math.round(cursor.x / grid) * grid, y: Math.round(cursor.y / grid) * grid };
  return dist(p, cursor) <= reach ? [make('grid', p, [], [])] : [];
}

/** Resolves the snap for one cursor position. */
export function resolveSnap(q: SnapQuery): SnapResult {
  if (q.suppressed) return freeSnap(q.cursor);
  const { cursor, tolerance: tol, scene, anchors, settings } = q;
  const on = (k: SnapKind) => settings.enabled.has(k);
  const cands: SnapResult[] = [];
  if (on('endpoint')) cands.push(...endpointCandidates(scene, cursor, tol));
  if (on('continuation') && q.continuations) cands.push(...continuationCandidates(scene, anchors, cursor, tol));
  if (on('centre')) cands.push(...centreCandidates(scene, cursor, tol));
  if (on('origin')) cands.push(...originCandidates(cursor, tol));
  if (on('intersection')) cands.push(...intersectionCandidates(scene, cursor, tol));
  if (on('midpoint')) cands.push(...midpointCandidates(scene, cursor, tol));
  if (on('quadrant')) cands.push(...quadrantCandidates(scene, cursor, tol));
  if (on('tangent')) cands.push(...tangentCandidates(scene, anchors, cursor, tol));
  if (on('onCurve')) cands.push(...onCurveCandidates(scene, cursor, tol));
  if (on('alignment')) cands.push(...alignmentCandidates(scene, anchors, cursor, tol));
  if (on('parallel') || on('perpendicular')) cands.push(...directionCandidates(scene, anchors, cursor, tol).filter((c) => on(c.kind)));
  if (on('grid') && settings.grid) cands.push(...gridCandidates(cursor, settings.grid, tol));
  if (cands.length === 0) return freeSnap(cursor);
  let best = cands[0]!;
  for (const c of cands.slice(1)) {
    if (c.priority < best.priority || (c.priority === best.priority && dist(c.point, cursor) < dist(best.point, cursor))) best = c;
  }
  return best;
}
