/**
 * Pure rules for the constraint tools: what each step accepts, the plain-words
 * refusal for a wrong pick, when a method has all its picks, the constraint the
 * picks make, and the key that says two constraints are the same relation.
 * No React, no host, no Three.js, so the rules are unit tested.
 */
import type { ResolvedSketch } from '../geometry/resolve';
import type { Vec2 } from '../geometry/vec2';
import type { Id, PointRole, PointSel, SketchConstraintKind, SketchEntity } from '../model/types';

/** The eleven constraint methods, in the order the Constraints menu lists them. */
export const CONSTRAINT_METHODS = [
  'coincident',
  'horizontal',
  'vertical',
  'parallel',
  'perpendicular',
  'tangent',
  'equal',
  'midpoint',
  'concentric',
  'symmetric',
  'fixed',
] as const;

export type ConstraintMethod = (typeof CONSTRAINT_METHODS)[number];

export function isConstraintMethod(kind: string): kind is ConstraintMethod {
  return (CONSTRAINT_METHODS as readonly string[]).includes(kind);
}

/** One thing the user picked: a point (an entity or a line end), a line, or a circle or arc. */
export type Pick =
  | { readonly kind: 'point'; readonly sel: PointSel; readonly at: Vec2 }
  | { readonly kind: 'line'; readonly id: Id; readonly at: Vec2 }
  | { readonly kind: 'curve'; readonly id: Id; readonly at: Vec2; readonly shape: 'circle' | 'arc' };

/** Which kinds of pick the next step takes. */
export interface Accept {
  readonly point: boolean;
  readonly line: boolean;
  readonly curve: boolean;
}

const NONE: Accept = { point: false, line: false, curve: false };
const POINT: Accept = { ...NONE, point: true };
const LINE: Accept = { ...NONE, line: true };
const CURVE: Accept = { ...NONE, curve: true };

/** How many picks a method takes. */
export function pickCount(method: ConstraintMethod): number {
  switch (method) {
    case 'horizontal':
    case 'vertical':
    case 'fixed':
      return 1;
    case 'symmetric':
      return 3;
    default:
      return 2;
  }
}

/** What the next pick may be, given the picks so far. */
export function acceptFor(method: ConstraintMethod, picks: readonly Pick[]): Accept {
  const first = picks[0];
  switch (method) {
    case 'coincident':
    case 'fixed':
      return POINT;
    case 'horizontal':
    case 'vertical':
    case 'parallel':
    case 'perpendicular':
      return LINE;
    case 'concentric':
      return CURVE;
    case 'equal':
      if (!first) return { ...LINE, curve: true };
      return first.kind === 'line' ? LINE : CURVE;
    case 'tangent':
      if (!first) return { ...LINE, curve: true };
      return first.kind === 'line' ? CURVE : { ...LINE, curve: true };
    case 'midpoint':
      if (!first) return { ...POINT, line: true };
      return first.kind === 'point' ? LINE : POINT;
    case 'symmetric':
      return picks.length < 2 ? POINT : { ...POINT, line: true };
  }
}

/** The plain-words reason a pick is refused at this step. */
export function refusalFor(method: ConstraintMethod, picks: readonly Pick[]): string {
  const first = picks[0];
  switch (method) {
    case 'coincident':
      return 'Coincident needs points. Pick a point, or the end of a line.';
    case 'horizontal':
      return 'Horizontal needs a line.';
    case 'vertical':
      return 'Vertical needs a line.';
    case 'parallel':
      return 'Parallel needs two lines.';
    case 'perpendicular':
      return 'Perpendicular needs two lines.';
    case 'equal':
      if (!first) return 'Equal needs two lines, or two circles or arcs.';
      return first.kind === 'line' ? 'Equal needs a second line.' : 'Equal needs a second circle or arc.';
    case 'tangent':
      if (first?.kind === 'line') return 'Tangent to a line needs a circle or an arc.';
      return 'Tangent needs a line and a circle or arc, or two circles or arcs.';
    case 'concentric':
      return 'Concentric needs circles or arcs.';
    case 'midpoint':
      if (first?.kind === 'point') return 'Midpoint needs a line for the second pick.';
      return 'Midpoint needs a point and a line.';
    case 'symmetric':
      if (picks.length < 2) return 'Symmetric needs two points, then a line or a point.';
      return 'Symmetric needs a line or a point as the axis.';
    case 'fixed':
      return 'Fix needs a point. Pick a point, or the end of a line.';
  }
}

/** What the status bar says the tool wants next. */
export function promptFor(method: ConstraintMethod, picks: readonly Pick[]): string {
  const n = picks.length;
  switch (method) {
    case 'coincident':
      return n === 0 ? 'Pick the first point, or the end of a line.' : 'Pick the second point.';
    case 'horizontal':
      return 'Pick a line.';
    case 'vertical':
      return 'Pick a line.';
    case 'parallel':
      return n === 0 ? 'Pick the first line.' : 'Pick the second line.';
    case 'perpendicular':
      return n === 0 ? 'Pick the first line.' : 'Pick the second line.';
    case 'equal':
      if (n === 0) return 'Pick a line, or a circle or arc.';
      return picks[0]!.kind === 'line' ? 'Pick the second line.' : 'Pick the second circle or arc.';
    case 'tangent':
      if (n === 0) return 'Pick a line, or a circle or arc.';
      return picks[0]!.kind === 'line' ? 'Pick a circle or arc to touch the line.' : 'Pick a line, or a circle or arc to touch.';
    case 'concentric':
      return n === 0 ? 'Pick a circle or an arc.' : 'Pick the second circle or arc.';
    case 'midpoint':
      if (n === 0) return 'Pick a point, then a line. Or a line, then a point.';
      return picks[0]!.kind === 'point' ? 'Pick the line.' : 'Pick the point.';
    case 'symmetric':
      if (n === 0) return 'Pick the first point.';
      if (n === 1) return 'Pick the second point.';
      return 'Pick the axis line, or the centre point.';
    case 'fixed':
      return 'Pick a point, or the end of a line.';
  }
}

/** Entity ids a pick refers to. A point pick refers to the entity it sits on. */
export function pickEntity(p: Pick): Id {
  return p.kind === 'point' ? p.sel.entity : p.id;
}

function sameSel(a: PointSel, b: PointSel): boolean {
  return a.entity === b.entity && a.point === b.point;
}

/** True when a pick is the same thing as an earlier one. */
export function isRepeat(picks: readonly Pick[], next: Pick): boolean {
  return picks.some((p) => {
    if (p.kind === 'point' && next.kind === 'point') return sameSel(p.sel, next.sel);
    if (p.kind === 'point' || next.kind === 'point') return false;
    return p.id === next.id;
  });
}

function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * The pick a clicked entity makes, given what the step accepts. A point entity is
 * itself. A line, circle or arc is a curve pick when curves are accepted. When only
 * points are accepted, the nearest end (or centre) is taken, if `endpoints` allows
 * it. Returns null when the entity cannot be used for this step.
 */
export function pickFromEntity(
  entity: SketchEntity,
  sketch: ResolvedSketch,
  accept: Accept,
  at: Vec2 | null,
  endpoints: boolean,
): Pick | null {
  const pointAt = (id: Id, role: PointRole, owner: Id): Pick | null => {
    const p = sketch.points.get(id);
    return p ? { kind: 'point', sel: { entity: owner, point: role }, at: p } : null;
  };
  const nearest = (cands: readonly Pick[]): Pick | null => {
    if (cands.length === 0) return null;
    if (!at) return cands[0]!;
    return cands.reduce((best, c) => (dist(c.at, at) < dist(best.at, at) ? c : best));
  };
  switch (entity.kind) {
    case 'point':
      if (!accept.point) return null;
      return pointAt(entity.id, 'self', entity.id);
    case 'line': {
      if (accept.line) {
        const a = sketch.points.get(entity.start);
        const b = sketch.points.get(entity.end);
        const mid = a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : (a ?? b ?? { x: 0, y: 0 });
        return { kind: 'line', id: entity.id, at: mid };
      }
      if (!accept.point || !endpoints) return null;
      return nearest([pointAt(entity.start, 'start', entity.id), pointAt(entity.end, 'end', entity.id)].filter(isPick));
    }
    case 'circle':
      if (accept.curve) return { kind: 'curve', id: entity.id, shape: 'circle', at: sketch.points.get(entity.center) ?? { x: 0, y: 0 } };
      if (!accept.point || !endpoints) return null;
      return pointAt(entity.center, 'center', entity.id);
    case 'arc':
      if (accept.curve) return { kind: 'curve', id: entity.id, shape: 'arc', at: sketch.points.get(entity.center) ?? { x: 0, y: 0 } };
      if (!accept.point || !endpoints) return null;
      return nearest([pointAt(entity.start, 'start', entity.id), pointAt(entity.end, 'end', entity.id), pointAt(entity.center, 'center', entity.id)].filter(isPick));
    default:
      return null;
  }
}

function isPick(p: Pick | null): p is Pick {
  return p !== null;
}

/** The constraint the picks make, once the method has all of them. */
export function buildConstraint(method: ConstraintMethod, picks: readonly Pick[]): SketchConstraintKind | null {
  if (picks.length !== pickCount(method)) return null;
  const sel = (i: number): PointSel | null => {
    const p = picks[i];
    return p && p.kind === 'point' ? p.sel : null;
  };
  const line = (i: number): Id | null => {
    const p = picks[i];
    return p && (p.kind === 'line' || p.kind === 'curve') ? p.id : null;
  };
  switch (method) {
    case 'coincident': {
      const a = sel(0);
      const b = sel(1);
      return a && b ? { kind: 'coincident', a, b } : null;
    }
    case 'horizontal': {
      const l = line(0);
      return l ? { kind: 'horizontal', line: l } : null;
    }
    case 'vertical': {
      const l = line(0);
      return l ? { kind: 'vertical', line: l } : null;
    }
    case 'parallel':
    case 'perpendicular':
    case 'tangent':
    case 'equal':
    case 'concentric': {
      const a = line(0);
      const b = line(1);
      if (!a || !b) return null;
      return { kind: method, a, b };
    }
    case 'midpoint': {
      const p = picks.find((x) => x.kind === 'point');
      const l = picks.find((x) => x.kind === 'line');
      return p && p.kind === 'point' && l ? { kind: 'midpoint', point: p.sel, line: l.id } : null;
    }
    case 'symmetric': {
      const a = sel(0);
      const b = sel(1);
      const third = picks[2];
      if (!a || !b || !third) return null;
      const about = third.kind === 'line' ? third.id : third.kind === 'point' ? third.sel : null;
      return about === null ? null : { kind: 'symmetric', a, b, about };
    }
    case 'fixed': {
      const p = sel(0);
      return p ? { kind: 'fixed', point: p } : null;
    }
  }
}

/** A point reference as written: the entity and the role. Used when no sketch is at hand. */
export function writtenSelKey(s: PointSel): string {
  return `${s.entity}.${s.point}`;
}

/**
 * A point reference as the point it names. A line end, an arc end or a circle centre
 * is the point entity it points at, so the same point written two ways is one key.
 */
export function physicalSelKey(sketch: ResolvedSketch): (s: PointSel) => string {
  return (s) => {
    const e = sketch.entities.get(s.entity);
    if (!e) return writtenSelKey(s);
    if (s.point === 'self') return s.entity;
    if (e.kind === 'line') return s.point === 'start' ? e.start : s.point === 'end' ? e.end : writtenSelKey(s);
    if (e.kind === 'arc') return s.point === 'start' ? e.start : s.point === 'end' ? e.end : s.point === 'center' ? e.center : writtenSelKey(s);
    if (e.kind === 'circle') return s.point === 'center' ? e.center : writtenSelKey(s);
    return writtenSelKey(s);
  };
}

/**
 * The key of the relation a constraint states. Two constraints with the same key
 * are the same relation on the same geometry, whatever order the picks came in.
 * Radius and diameter of one circle share a key: they state one size.
 */
export function relationKey(k: SketchConstraintKind, selKey: (s: PointSel) => string = writtenSelKey): string {
  const pair = (a: string, b: string) => [a, b].sort().join('|');
  switch (k.kind) {
    case 'coincident':
      return `coincident|${pair(selKey(k.a), selKey(k.b))}`;
    case 'horizontal':
    case 'vertical':
      return `${k.kind}|${k.line}`;
    case 'parallel':
    case 'perpendicular':
    case 'tangent':
    case 'equal':
    case 'concentric':
    case 'collinear':
      return `${k.kind}|${pair(k.a, k.b)}`;
    case 'midpoint':
      return `midpoint|${selKey(k.point)}|${k.line}`;
    case 'symmetric': {
      const about = typeof k.about === 'string' ? k.about : selKey(k.about);
      return `symmetric|${pair(selKey(k.a), selKey(k.b))}|${about}`;
    }
    case 'fixed':
      return `fixed|${selKey(k.point)}`;
    case 'distance':
    case 'horizontalDistance':
    case 'verticalDistance':
      return `${k.kind}|${pair(selKey(k.a), selKey(k.b))}`;
    case 'angle':
      return `angle|${pair(k.a, k.b)}`;
    case 'radius':
    case 'diameter':
      return `size|${k.entity}`;
  }
}

/** The existing constraint with the same relation, if one is there. */
export function findSameRelation<T extends { readonly constraint: SketchConstraintKind }>(
  constraints: readonly T[],
  k: SketchConstraintKind,
  selKey: (s: PointSel) => string = writtenSelKey,
): T | undefined {
  const key = relationKey(k, selKey);
  return constraints.find((c) => relationKey(c.constraint, selKey) === key);
}

/** The name shown in refusals and tooltips. */
export function methodName(method: ConstraintMethod): string {
  switch (method) {
    case 'coincident':
      return 'Coincident';
    case 'horizontal':
      return 'Horizontal';
    case 'vertical':
      return 'Vertical';
    case 'parallel':
      return 'Parallel';
    case 'perpendicular':
      return 'Perpendicular';
    case 'tangent':
      return 'Tangent';
    case 'equal':
      return 'Equal';
    case 'midpoint':
      return 'Midpoint';
    case 'concentric':
      return 'Concentric';
    case 'symmetric':
      return 'Symmetric';
    case 'fixed':
      return 'Fix';
  }
}
