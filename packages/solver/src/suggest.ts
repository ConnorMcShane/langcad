// Automatic constraint suggestions for a newly drawn entity. Pure: no solver, no state. Each suggestion is a
// ready-to-add ConstraintKind with the size of the mismatch it accepted, so the UI can rank them. Tolerances
// are explicit: `distance` in mm, `angle` in radians.

import type { ConstraintSuggestion, Id, Point2, PointSel, SketchEntity, SketchInput, SuggestTolerances } from './types';

const PI = Math.PI;

function pointsOf(sketch: SketchInput): Map<Id, Point2> {
  const m = new Map<Id, Point2>();
  for (const e of sketch.entities) if (e.kind === 'point') m.set(e.id, { x: e.x, y: e.y });
  return m;
}

/** Angle between two directions as lines (modulo pi), in [0, pi/2]. */
function lineAngle(ax: number, ay: number, bx: number, by: number): number {
  const a = Math.atan2(ay, ax), b = Math.atan2(by, bx);
  let d = Math.abs(a - b) % PI;
  if (d > PI / 2) d = PI - d;
  return d;
}

/** Distance from point p to segment a-b. */
function segmentDistance(p: Point2, a: Point2, b: Point2): { dist: number; foot: Point2 } {
  const dx = b.x - a.x, dy = b.y - a.y;
  const L2 = dx * dx + dy * dy;
  const t = L2 > 0 ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2)) : 0;
  const foot = { x: a.x + t * dx, y: a.y + t * dy };
  return { dist: Math.hypot(p.x - foot.x, p.y - foot.y), foot };
}

/** Distance from p to the infinite line through a-b, or Infinity for a degenerate line. */
function lineDistance(p: Point2, a: Point2, b: Point2): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const L = Math.hypot(dx, dy);
  if (L === 0) return Infinity;
  return Math.abs(dx * (p.y - a.y) - dy * (p.x - a.x)) / L;
}

function sel(id: Id): PointSel {
  return { entity: id, point: 'self' };
}

export function suggestConstraints(sketch: SketchInput, entityId: Id, tol: SuggestTolerances): ConstraintSuggestion[] {
  const pts = pointsOf(sketch);
  const byId = new Map<Id, SketchEntity>(sketch.entities.map((e) => [e.id, e] as const));
  const me = byId.get(entityId);
  if (!me || me.kind === 'spline' || me.kind === 'point') return [];
  const out: ConstraintSuggestion[] = [];
  const add = (s: Omit<ConstraintSuggestion, 'reason'> & { reason?: string }) => {
    out.push({ reason: s.reason ?? '', ...s });
  };
  const lineEnds = (l: Extract<SketchEntity, { kind: 'line' }>) => ({ a: pts.get(l.start)!, b: pts.get(l.end)! });
  const centreOf = (c: Extract<SketchEntity, { kind: 'circle' | 'arc' }>) => pts.get(c.center)!;
  const radiusOf = (c: Extract<SketchEntity, { kind: 'circle' | 'arc' }>): number => {
    if (c.kind === 'circle') return c.radius;
    const s = pts.get(c.start)!, o = centreOf(c);
    return Math.hypot(s.x - o.x, s.y - o.y);
  };
  const others = sketch.entities.filter((e) => e.id !== entityId);

  if (me.kind === 'line') {
    const { a, b } = lineEnds(me);
    const dx = b.x - a.x, dy = b.y - a.y;
    const L = Math.hypot(dx, dy);
    if (L > 0) {
      const hAng = Math.atan2(Math.abs(dy), Math.abs(dx));
      if (hAng <= tol.angle) {
        add({ kind: 'horizontal', constraint: { kind: 'horizontal', line: me.id }, entityIds: [me.id], error: hAng, reason: `'${me.id}' is horizontal within ${(tol.angle * 180 / PI).toFixed(2)} degrees.` });
      }
      const vAng = Math.atan2(Math.abs(dx), Math.abs(dy));
      if (vAng <= tol.angle) {
        add({ kind: 'vertical', constraint: { kind: 'vertical', line: me.id }, entityIds: [me.id], error: vAng, reason: `'${me.id}' is vertical within ${(tol.angle * 180 / PI).toFixed(2)} degrees.` });
      }
    }
    for (const o of others) {
      if (o.kind !== 'line') continue;
      const oe = lineEnds(o);
      const odx = oe.b.x - oe.a.x, ody = oe.b.y - oe.a.y;
      if (L === 0 || Math.hypot(odx, ody) === 0) continue;
      const ang = lineAngle(dx, dy, odx, ody);
      if (ang <= tol.angle) {
        add({ kind: 'parallel', constraint: { kind: 'parallel', a: me.id, b: o.id }, entityIds: [me.id, o.id], error: ang, reason: `'${me.id}' is parallel to '${o.id}' within tolerance.` });
      }
      if (Math.abs(ang - PI / 2) <= tol.angle) {
        add({ kind: 'perpendicular', constraint: { kind: 'perpendicular', a: me.id, b: o.id }, entityIds: [me.id, o.id], error: Math.abs(ang - PI / 2), reason: `'${me.id}' is perpendicular to '${o.id}' within tolerance.` });
      }
      if (Math.abs(Math.hypot(dx, dy) - Math.hypot(odx, ody)) <= tol.distance) {
        add({ kind: 'equal', constraint: { kind: 'equal', a: me.id, b: o.id }, entityIds: [me.id, o.id], error: Math.abs(Math.hypot(dx, dy) - Math.hypot(odx, ody)), reason: `'${me.id}' has the same length as '${o.id}' within tolerance.` });
      }
    }
  }

  // Coincidence of this entity's points with existing points, and point-on-curve.
  const ownPoints: Id[] =
    me.kind === 'line' ? [me.start, me.end]
    : me.kind === 'arc' ? [me.start, me.end, me.center]
    : me.kind === 'circle' ? [me.center]
    : [];
  for (const pid of ownPoints) {
    const p = pts.get(pid);
    if (!p) continue;
    for (const q of sketch.entities) {
      if (q.kind !== 'point' || q.id === pid || ownPoints.includes(q.id)) continue;
      const d = Math.hypot(p.x - q.x, p.y - q.y);
      if (d <= tol.distance) {
        add({ kind: 'coincident', constraint: { kind: 'coincident', a: sel(pid), b: sel(q.id) }, entityIds: [pid, q.id], error: d, reason: `'${pid}' is at the same place as '${q.id}' within tolerance.` });
      }
    }
    for (const o of others) {
      if (o.kind === 'line') {
        const { a, b } = lineEnds(o);
        if (o.start === pid || o.end === pid) continue;
        const sd = segmentDistance(p, a, b).dist;
        if (sd <= tol.distance) {
          add({ kind: 'coincident', constraint: { kind: 'coincident', a: sel(pid), curve: o.id }, entityIds: [pid, o.id], error: sd, reason: `'${pid}' lies on line '${o.id}' within tolerance.` });
        }
      } else if (o.kind === 'circle' || o.kind === 'arc') {
        const c = centreOf(o);
        const r = radiusOf(o);
        const dev = Math.abs(Math.hypot(p.x - c.x, p.y - c.y) - r);
        if (dev <= tol.distance) {
          add({ kind: 'coincident', constraint: { kind: 'coincident', a: sel(pid), curve: o.id }, entityIds: [pid, o.id], error: dev, reason: `'${pid}' lies on '${o.id}' within tolerance.` });
        }
      }
    }
  }

  // Tangency: at a shared end point (line and arc), or where a line touches a circle or arc.
  if (me.kind === 'line') {
    const { a, b } = lineEnds(me);
    for (const o of others) {
      if (o.kind === 'arc' || o.kind === 'circle') {
        const c = centreOf(o);
        const r = radiusOf(o);
        const dev = Math.abs(lineDistance(c, a, b) - r);
        const shared = o.kind === 'arc' ? [o.start, o.end].find((s) => s === me.start || s === me.end) : undefined;
        if (shared !== undefined) {
          const p = pts.get(shared)!;
          const rv = { x: p.x - c.x, y: p.y - c.y };
          const rl = Math.hypot(rv.x, rv.y);
          const ld = Math.hypot(b.x - a.x, b.y - a.y);
          if (rl > 0 && ld > 0) {
            const ang = Math.abs(PI / 2 - Math.acos(Math.min(1, Math.abs(((b.x - a.x) * rv.x + (b.y - a.y) * rv.y) / (ld * rl)))));
            if (ang <= tol.angle) {
              add({ kind: 'tangent', constraint: { kind: 'tangent', a: me.id, b: o.id }, entityIds: [me.id, o.id], error: ang, reason: `'${me.id}' meets '${o.id}' at a shared end point and is tangent there within tolerance.` });
            }
          }
        } else if (dev <= tol.distance) {
          add({ kind: 'tangent', constraint: { kind: 'tangent', a: me.id, b: o.id }, entityIds: [me.id, o.id], error: dev, reason: `'${me.id}' touches '${o.id}' within tolerance.` });
        }
      }
    }
  }
  if (me.kind === 'circle' || me.kind === 'arc') {
    const c = centreOf(me);
    const r = radiusOf(me);
    for (const o of others) {
      if (o.kind === 'line') {
        const { a, b } = lineEnds(o);
        const dev = Math.abs(lineDistance(c, a, b) - r);
        if (dev <= tol.distance) {
          add({ kind: 'tangent', constraint: { kind: 'tangent', a: o.id, b: me.id }, entityIds: [o.id, me.id], error: dev, reason: `'${o.id}' touches '${me.id}' within tolerance.` });
        }
      } else if (o.kind === 'circle' || o.kind === 'arc') {
        const oc = centreOf(o);
        const or = radiusOf(o);
        const d = Math.hypot(c.x - oc.x, c.y - oc.y);
        const ext = Math.abs(d - (r + or));
        const int = Math.abs(d - Math.abs(r - or));
        if (ext <= tol.distance) {
          add({ kind: 'tangent', constraint: { kind: 'tangent', a: me.id, b: o.id, internal: false }, entityIds: [me.id, o.id], error: ext, reason: `'${me.id}' and '${o.id}' touch externally within tolerance.` });
        }
        if (int <= tol.distance && r !== or) {
          add({ kind: 'tangent', constraint: { kind: 'tangent', a: me.id, b: o.id, internal: true }, entityIds: [me.id, o.id], error: int, reason: `'${me.id}' and '${o.id}' touch internally within tolerance.` });
        }
        if (Math.abs(r - or) <= tol.distance) {
          add({ kind: 'equal', constraint: { kind: 'equal', a: me.id, b: o.id }, entityIds: [me.id, o.id], error: Math.abs(r - or), reason: `'${me.id}' has the same radius as '${o.id}' within tolerance.` });
        }
      }
    }
  }

  // Stable order: best fit first, then by kind name, so repeated calls agree.
  out.sort((x, y) => x.error - y.error || x.kind.localeCompare(y.kind) || x.entityIds.join().localeCompare(y.entityIds.join()));
  return out;
}
