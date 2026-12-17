/**
 * Linear pattern (P3-04e): copies of picked points and circles, in one or two directions. The first step in each direction
 * is a construction line (the master) from the original's centre to the first copy: its length is an ordinary size and its
 * direction is a relation (horizontal, vertical, or parallel to a picked line). Every other copy is joined to the copy
 * before it by a construction line that is parallel and equal in length to the master. So two relations fix each copy
 * (its two coordinates), a size edit on the master moves every copy, and no relation is repeated.
 * Circles copy with equal radius to their original. Pure: no document, no solver. The plan is one `add` batch.
 */
import type { ResolvedSketch } from '../geometry/resolve';
import type { Vec2 } from '../geometry/vec2';
import type { Id, IdSource, SketchBatch, SketchConstraint, SketchConstraintKind, SketchEntity } from '../model/types';

export type PatternDirection = { readonly kind: 'horizontal' | 'vertical' } | { readonly kind: 'line'; readonly line: Id };

export interface LinearPatternInput {
  readonly sketch: ResolvedSketch;
  readonly entities: readonly SketchEntity[];
  readonly picks: readonly Id[];
  /** The first direction. The second, when there is one, is perpendicular to it. */
  readonly direction: PatternDirection;
  /** Copies in each direction, the original included (so 5 is four copies after it). Each is at least 1. */
  readonly count: readonly [number, number];
  /** The spacing in each direction, in mm. The second spacing is used only when count[1] is above 1. */
  readonly distance: readonly [number, number];
  readonly ids: IdSource;
  /**
   * The sketch's relations. When given, each picked point is fixed in place by one relation, unless a fixed relation
   * already holds it: the spacing is then the one size that moves the copies, and the original does not drift. Without
   * it (the planner's own tests) no relation is added to the originals.
   */
  readonly constraints?: readonly SketchConstraint[];
}

export interface LinearPatternPlan {
  readonly batch: SketchBatch;
  /** Where each copy's centre is (the picked points and circle centres), for the preview. */
  readonly points: readonly Vec2[];
}

const EPS = 1e-6;

export function planLinearPattern(input: LinearPatternInput): LinearPatternPlan | { error: string } {
  const { sketch, ids } = input;
  const [n1, n2] = input.count;
  const [d1, d2] = input.distance;
  if (!Number.isInteger(n1) || n1 < 1 || !Number.isInteger(n2) || n2 < 1) return { error: 'The count must be a whole number of 1 or more.' };
  if (n1 * n2 < 2) return { error: 'A pattern needs at least two copies: raise a count.' };
  if (!(d1 > EPS) || (n2 > 1 && !(d2 > EPS))) return { error: 'The distance must be more than zero.' };
  const byId = new Map(input.entities.map((e) => [e.id, e] as const));
  if (input.picks.length === 0) return { error: 'Pick the holes or points to pattern first.' };
  if (input.direction.kind === 'line') {
    const dl = byId.get(input.direction.line);
    if (!dl || dl.kind !== 'line') return { error: 'Click a line for the direction.' };
    const a = sketch.points.get(dl.start);
    const b = sketch.points.get(dl.end);
    if (!a || !b || Math.hypot(b.x - a.x, b.y - a.y) < EPS) return { error: 'The direction line has no length.' };
  }

  // The picked things: a point, or the centre of a circle (a circle is the only curve a pattern copies).
  type Anchor = { readonly pointId: Id; readonly circle?: { readonly id: Id; readonly radius: number }; readonly at: Vec2 };
  const anchors: Anchor[] = [];
  for (const id of input.picks) {
    const e = byId.get(id);
    if (!e) return { error: 'A picked piece is no longer in the sketch.' };
    if (e.kind === 'point') {
      const at = sketch.points.get(e.id);
      if (!at) return { error: 'A picked point has no place.' };
      anchors.push({ pointId: e.id, at });
    } else if (e.kind === 'circle') {
      const at = sketch.points.get(e.center);
      if (!at) return { error: 'A picked circle has no centre.' };
      anchors.push({ pointId: e.center, circle: { id: e.id, radius: e.radius }, at });
    } else {
      return { error: 'A linear pattern copies points and circles for now.' };
    }
  }

  // The first direction and the second (perpendicular to it).
  const dirA = input.direction;
  const dirLine: Id | null = dirA.kind === 'line' ? dirA.line : null;
  const unit = (() => {
    if (dirA.kind === 'horizontal') return { x: 1, y: 0 };
    if (dirA.kind === 'vertical') return { x: 0, y: 1 };
    const l = byId.get(dirLine!) as { start: Id; end: Id };
    const a = sketch.points.get(l.start)!;
    const b = sketch.points.get(l.end)!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    return { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  })();
  const unitB = { x: -unit.y, y: unit.x };

  const entities: SketchEntity[] = [];
  const constraints: SketchConstraint[] = [];
  const relate = (constraint: SketchConstraintKind) => constraints.push({ id: ids.next('k'), enabled: true, constraint });
  const points: Vec2[] = [];
  if (input.constraints) {
    // A point already fixed by a relation is not fixed again: a second fixed relation would be redundant.
    const fixed = new Set(input.constraints.filter((c) => c.enabled && c.constraint.kind === 'fixed').map((c) => (c.constraint as { point: { entity: Id } }).point.entity));
    const done = new Set<Id>();
    for (const a of anchors) {
      if (fixed.has(a.pointId) || done.has(a.pointId)) continue;
      done.add(a.pointId);
      relate({ kind: 'fixed', point: { entity: a.pointId, point: 'self' } });
    }
  }

  // The masters: the first pick's first step in each direction. They are created before the others, so the others can name them.
  let masterA: Id | null = null; // the construction line for the first direction
  let masterB: Id | null = null; // the construction line for the second direction
  const dirRelation = (kind: 'A' | 'B'): SketchConstraintKind => {
    if (kind === 'A') {
      if (dirA.kind === 'horizontal') return { kind: 'horizontal', line: masterA! };
      if (dirA.kind === 'vertical') return { kind: 'vertical', line: masterA! };
      return { kind: 'parallel', a: masterA!, b: dirLine! };
    }
    if (dirA.kind === 'horizontal') return { kind: 'vertical', line: masterB! };
    if (dirA.kind === 'vertical') return { kind: 'horizontal', line: masterB! };
    return { kind: 'perpendicular', a: masterB!, b: dirLine! };
  };

  anchors.forEach((anchor, index) => {
    // Position and naming of each copy of this anchor: copies[i][j] is the centre point id, (0,0) is the anchor itself.
    const centre: Id[][] = [];
    for (let i = 0; i < n1; i++) {
      centre.push([]);
      for (let j = 0; j < n2; j++) {
        if (i === 0 && j === 0) {
          centre[i]![j] = anchor.pointId;
          continue;
        }
        const pid = ids.next('p');
        centre[i]![j] = pid;
        const at = { x: anchor.at.x + i * d1 * unit.x + j * d2 * unitB.x, y: anchor.at.y + i * d1 * unit.y + j * d2 * unitB.y };
        points.push(at);
        entities.push({ id: pid, kind: 'point', x: at.x, y: at.y });
        if (anchor.circle) {
          const cid = ids.next('c');
          entities.push({ id: cid, kind: 'circle', center: pid, radius: anchor.circle.radius });
          relate({ kind: 'equal', a: cid, b: anchor.circle.id });
        }
      }
    }
    // The steps: each copy's helper line runs from its parent copy. The first pick's first steps are the masters.
    for (let i = 0; i < n1; i++) {
      for (let j = 0; j < n2; j++) {
        if (i === 0 && j === 0) continue;
        const parent = i > 0 ? centre[i - 1]![j]! : centre[0]![j - 1]!;
        const child = centre[i]![j]!;
        const lid = ids.next('l');
        const isMasterA = index === 0 && i === 1 && j === 0;
        const isMasterB = index === 0 && i === 0 && j === 1;
        entities.push({ id: lid, kind: 'line', start: parent, end: child, construction: true });
        if (isMasterA) {
          masterA = lid;
          relate({ kind: 'distance', a: { entity: parent, point: 'self' }, b: { entity: child, point: 'self' }, value: { expr: `${d1} mm` } });
        } else if (isMasterB) {
          masterB = lid;
          relate({ kind: 'distance', a: { entity: parent, point: 'self' }, b: { entity: child, point: 'self' }, value: { expr: `${d2} mm` } });
        } else {
          const master = i > 0 ? masterA : masterB;
          if (!master) continue; // unreachable: a step in the second direction exists only when the first pick made its master
          relate({ kind: 'parallel', a: lid, b: master });
          relate({ kind: 'equal', a: lid, b: master });
        }
      }
    }
  });

  // The masters' directions, once both exist (the first pick's copies create them).
  if (masterA) relate(dirRelation('A'));
  if (masterB) relate(dirRelation('B'));
  return { batch: { entities, constraints, deferred: [] }, points };
}
