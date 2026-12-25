// What stays put when one size of a sketch is changed: the rest of the outline moves as little as it can.

import type { FlatEntity, Id, PointSel, SketchConstraintKind, SketchFeature } from '@cad/language';
import type { SolverConstraint, SolveRequest, SolveResult } from '../contracts/solver';

/** The ids of a sketch's enabled size constraints (the ones a size can move a part through). */
export function sizeConstraintIds(f: SketchFeature): Id[] {
  const SIZE = new Set(['distance', 'horizontalDistance', 'verticalDistance', 'distanceToLine', 'distanceBetweenLines', 'radius', 'diameter', 'angle']);
  return f.constraints.filter((c) => c.enabled && SIZE.has(c.constraint.kind)).map((c) => c.id);
}

/** Entity ids a constraint refers to, as the sketch reads them (P3-03b). Mirrors the sketch's own reference rule. */
function constraintEntityRefs(k: SketchConstraintKind): Id[] {
  const sel = (s?: PointSel): Id[] => (s ? [s.entity] : []);
  const idOf = (v: Id | PointSel): Id[] => (typeof v === 'string' ? [v] : [v.entity]);
  switch (k.kind) {
    case 'coincident':
      return [...sel(k.a), ...sel(k.b)];
    case 'horizontal':
    case 'vertical':
      return [k.line];
    case 'parallel':
    case 'perpendicular':
    case 'tangent':
    case 'equal':
    case 'concentric':
    case 'collinear':
      return [k.a, k.b];
    case 'midpoint':
      return [...sel(k.point), k.line];
    case 'symmetric':
      return [...sel(k.a), ...sel(k.b), ...idOf(k.about)];
    case 'fixed':
      return sel(k.point);
    case 'distance':
    case 'horizontalDistance':
    case 'verticalDistance':
      return [...sel(k.a), ...sel(k.b)];
    case 'angle':
      return [k.a, k.b];
    case 'radius':
    case 'diameter':
      return [k.entity];
    case 'distanceToLine':
      return [...sel(k.a), k.line];
    case 'distanceBetweenLines':
      return [k.a, k.b];
    case 'pointOnCurve':
      return [...sel(k.point), k.curve];
    case 'offset':
      return k.pairs.flatMap((p) => [p.original, p.copy]);
  }
  return [];
}

/** The point entities of an entity, as the sketch stores them. */
function pointsOfEntity(e: SketchFeature['entities'][number]): Id[] {
  switch (e.kind) {
    case 'point':
      return [e.id];
    case 'line':
      return [e.start, e.end];
    case 'circle':
      return [e.center];
    case 'arc':
      return [e.center, e.start, e.end];
    case 'spline':
      return [...e.controlPoints];
  }
}

/**
 * The entities connected to `start` through the sketch's constraints, not counting the constraints in `skip` (P3-03b).
 * Two entities are connected when a constraint names both, or when one is a line, arc or circle and the other is one of
 * its points. Returns the connected entities and the points among them.
 */
function connectedPart(f: SketchFeature, start: Id, skip: ReadonlySet<Id>): { entities: Set<Id>; points: Id[] } {
  const byId = new Map(f.entities.map((e) => [e.id, e] as const));
  const adj = new Map<Id, Id[]>();
  const link = (a: Id, b: Id): void => {
    if (a === b) return;
    adj.set(a, [...(adj.get(a) ?? []), b]);
    adj.set(b, [...(adj.get(b) ?? []), a]);
  };
  for (const e of f.entities) for (const p of pointsOfEntity(e)) link(e.id, p);
  for (const c of f.constraints) {
    if (!c.enabled || skip.has(c.id)) continue;
    const refs = constraintEntityRefs(c.constraint);
    for (const r of refs.slice(1)) link(refs[0]!, r);
  }
  const seen = new Set<Id>([start]);
  const queue: Id[] = [start];
  while (queue.length > 0) {
    const id = queue.shift()!;
    for (const n of adj.get(id) ?? []) {
      if (seen.has(n)) continue;
      seen.add(n);
      queue.push(n);
    }
  }
  const points = new Set<Id>();
  for (const id of seen) {
    const e = byId.get(id);
    if (e?.kind === 'point') points.add(id);
    else if (e) for (const p of pointsOfEntity(e)) points.add(p);
  }
  return { entities: seen, points: [...points].filter((p) => byId.get(p)?.kind === 'point') };
}

/** A solver request for the plan of a changed size: its helpers are named `hold:` or `rigid:`, and are not in the answer. */
interface HoldPlan {
  readonly request: SolveRequest;
}

/**
 * The most solves a changed size may add before the plain solve decides (P3-03b). One extra solve at most, so a regeneration
 * with changed sizes costs at most about twice the plain solve. The plan is one request for all changed sizes together.
 */
export const MAX_PLAN_SOLVES = 1;

/** The rigid groups a plan may hold together: a plate with more points than this is not made rigid (its pairs grow fast). */
const MAX_RIGID_GROUP = 12;

/**
 * The corner rule (P3-03c). A changed radius of an arc moves that arc and every arc equal to it, with their points. A changed
 * chamfer leg moves the cut end it is measured from. Those points are the only ones that move; every other point is held, so
 * the outer sides of a rounded or chamfered plate stay where they are, and no relation is added to the sketch. Returns the
 * changed constraints the rule covers and the points that move, or null when no changed size is a corner size.
 */
function cornerRule(f: SketchFeature, changedSet: ReadonlySet<Id>, fixedPoints: ReadonlySet<Id>): { covered: Set<Id>; moving: Set<Id> } | null {
  const covered = new Set<Id>();
  const moving = new Set<Id>();
  const arcs = new Map<Id, Extract<SketchFeature['entities'][number], { kind: 'arc' }>>();
  const lines = new Map<Id, Extract<SketchFeature['entities'][number], { kind: 'line' }>>();
  for (const e of f.entities) {
    if (e.kind === 'arc') arcs.set(e.id, e);
    else if (e.kind === 'line') lines.set(e.id, e);
  }
  for (const c of f.constraints) {
    if (!c.enabled || !changedSet.has(c.id)) continue;
    const k = c.constraint;
    if (k.kind === 'radius' && arcs.has(k.entity)) {
      covered.add(c.id);
      // The arcs equal to this one (a corner's partner in one edit) change with it.
      const group = new Set<Id>([k.entity]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const d of f.constraints) {
          if (!d.enabled || d.constraint.kind !== 'equal') continue;
          const { a, b } = d.constraint;
          if (group.has(a) === group.has(b) || !arcs.has(a) || !arcs.has(b)) continue;
          group.add(a);
          group.add(b);
          grew = true;
        }
      }
      for (const id of group) {
        const arc = arcs.get(id)!;
        for (const p of [arc.center, arc.start, arc.end]) moving.add(p);
      }
    } else if (k.kind === 'distanceToLine' && (k.a.point === 'start' || k.a.point === 'end') && lines.has(k.a.entity)) {
      const line = lines.get(k.a.entity)!;
      const end = k.a.point === 'start' ? line.start : line.end;
      if (fixedPoints.has(end)) continue;
      covered.add(c.id);
      moving.add(end);
    }
  }
  return covered.size > 0 ? { covered, moving } : null;
}

/**
 * The one plan for a sketch whose sizes changed (P3-03b). Each changed point-to-line size holds the reference line's connected
 * part where it is, so the point moves and the plate does not. For two parallel lines (distance between lines), the first
 * line is held at its ends, so the second moves. If a changed size's point is fixed, the point cannot move, so the reference
 * part is kept rigid instead and may slide as one, with its translation along y pinned to the point. With no changed size
 * there is no plan, and the solve is the plain one.
 */
export function holdPlan(f: SketchFeature, entities: FlatEntity[], constraints: SolverConstraint[], changed: readonly Id[]): HoldPlan | null {
  // An offset's solver relations are named `id#n`: a change to any of them is a change to the offset `id`.
  const changedSet = new Set(changed.map((id) => id.split('#')[0]!));
  const fixedPoints = new Set<Id>();
  for (const c of f.constraints) if (c.enabled && c.constraint.kind === 'fixed') fixedPoints.add(c.constraint.point.entity);
  const at = new Map(entities.filter((e): e is Extract<FlatEntity, { kind: 'point' }> => e.kind === 'point').map((e) => [e.id, e] as const));
  const held = new Set<Id>();
  const heldEntities = new Set<Id>();
  const heldRadii = new Map<Id, number>();
  const rigid: { group: Id[]; mover: Id }[] = [];
  const circles = new Map<Id, Extract<SketchFeature['entities'][number], { kind: 'circle' }>>();
  for (const e of f.entities) if (e.kind === 'circle') circles.set(e.id, e);
  let pinned = false;
  const corner = cornerRule(f, changedSet, fixedPoints);
  for (const c of f.constraints) {
    if (!c.enabled || !changedSet.has(c.id) || corner?.covered.has(c.id)) continue;
    const k = c.constraint;
    if (k.kind === 'distanceToLine') {
      const part = connectedPart(f, k.line, changedSet);
      for (const p of part.points) held.add(p);
      for (const e of part.entities) heldEntities.add(e);
      if (fixedPoints.has(k.a.entity)) pinned = true;
      rigid.push({ group: part.points, mover: k.a.entity });
    } else if (k.kind === 'offset') {
      // ADR-013 under P3-03b: the originals hold where they are, and the copies move to the new distance.
      for (const pair of k.pairs) {
        const original = f.entities.find((e) => e.id === pair.original);
        if (!original) continue;
        heldEntities.add(original.id);
        for (const pid of pointsOfEntity(original)) {
          held.add(pid);
          heldEntities.add(pid);
        }
        // A circle's radius is not a point: it is held at its stored (solved) value, as the point positions are.
        if (original.kind === 'circle') heldRadii.set(original.id, original.radius);
      }
    } else if (k.kind === 'distance' && !fixedPoints.has(k.a.entity) && !fixedPoints.has(k.b.entity)) {
      // P3-04h: a size between two points, neither placed, keeps the side it starts from (the master line of a pattern starts
      // at the original, so a spacing change moves the copies and not the original). Soft: the plain solve decides if it fails.
      held.add(k.a.entity);
      heldEntities.add(k.a.entity);
    } else if ((k.kind === 'diameter' || k.kind === 'radius') && circles.has(k.entity) && !fixedPoints.has(circles.get(k.entity)!.center)) {
      // P3-04h: a circle's size keeps its centre where it is (the ring's centre stays, the diameter changes).
      const centre = circles.get(k.entity)!.center;
      held.add(centre);
      heldEntities.add(centre);
    } else if (k.kind === 'distanceBetweenLines') {
      const line = f.entities.find((e) => e.id === k.a);
      if (line?.kind === 'line') {
        for (const p of [line.start, line.end]) held.add(p);
        heldEntities.add(line.id);
        heldEntities.add(line.start);
        heldEntities.add(line.end);
      }
    }
  }
  if (corner) {
    for (const e of f.entities) {
      for (const p of pointsOfEntity(e)) if (!corner.moving.has(p)) held.add(p);
    }
    for (const e of f.entities) {
      if (pointsOfEntity(e).every((p) => held.has(p))) heldEntities.add(e.id);
    }
  }
  if (pinned) {
    const pairs: SolverConstraint[] = [];
    for (const { group, mover } of rigid) {
      if (group.length < 2 || group.length > MAX_RIGID_GROUP) continue;
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length; j++) {
          const a = at.get(group[i]!);
          const b = at.get(group[j]!);
          if (!a || !b) continue;
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (d < 1e-9) continue;
          pairs.push({ id: `rigid:${group[i]}:${group[j]}`, constraint: { kind: 'distance', a: { entity: group[i]!, point: 'self' }, b: { entity: group[j]!, point: 'self' }, value: d } });
        }
      }
      // The group's translation along y is pinned to the fixed point, so the plate cannot slide up or down.
      const g0 = at.get(group[0]!);
      const m = at.get(mover);
      if (g0 && m && !group.includes(mover)) {
        pairs.push({ id: `rigid:y:${group[0]}:${mover}`, constraint: { kind: 'verticalDistance', a: { entity: group[0]!, point: 'self' }, b: { entity: mover, point: 'self' }, value: m.y - g0.y } });
      }
    }
    if (pairs.length === 0) return null;
    return { request: { entities, constraints: [...constraints, ...pairs] } };
  }
  if (held.size === 0 && heldRadii.size === 0) return null;
  // The held part is where it is, so its own unchanged constraints are already met by it. Leaving them out keeps them from
  // being reported as redundant against the holds. Changed constraints stay, so a size that moves inside the part is not
  // frozen: the plan then fails and the plain solve decides.
  const inside = new Set(
    f.constraints
      .filter((c) => c.enabled && !changedSet.has(c.id) && constraintEntityRefs(c.constraint).every((r) => heldEntities.has(r)))
      .map((c) => c.id),
  );
  const kept = constraints.filter((c) => !inside.has(c.id));
  const holds: SolverConstraint[] = [
    ...[...held].map((p): SolverConstraint => ({ id: `hold:${p}`, constraint: { kind: 'fixed', point: { entity: p, point: 'self' } } })),
    ...[...heldRadii].map(([e, r]): SolverConstraint => ({ id: `hold:r:${e}`, constraint: { kind: 'radius', entity: e, value: r } })),
  ];
  return { request: { entities, constraints: [...kept, ...holds] } };
}

/** The sketch's entities at the positions a solve found: the start of a plain solve that is already a solution. */
function seededAt(request: SolveRequest, at: SolveResult): SolveRequest {
  const entities = request.entities.map((e): FlatEntity => {
    if (e.kind === 'point') {
      const p = at.points[e.id];
      return p ? { ...e, x: p.x, y: p.y } : e;
    }
    if (e.kind === 'circle' && at.radii[e.id] !== undefined) return { ...e, radius: at.radii[e.id]! };
    return e;
  });
  return { ...request, entities };
}

/**
 * The solve of a sketch. A plan (at most MAX_PLAN_SOLVES of them) is accepted when it has no conflict and no failure. Its own
 * helper constraints (`hold:` and `rigid:`) are removed from the answer, and redundancy among them is not reported. Otherwise
 * the plain solve decides.
 */
export async function solveWithPlan(
  request: SolveRequest,
  plan: HoldPlan | null,
  solve: (req: SolveRequest) => Promise<SolveResult>,
): Promise<SolveResult> {
  if (plan) {
    const r = await solve(plan.request);
    if ((r.status === 'solved' || r.status === 'redundant') && r.conflicting.length === 0) {
      // The plan's positions are the answer. Its dof, defined state and redundancy are not: they describe the system with
      // the helpers in it, so a plate with a hold reads as fixed. The sketch's own answer is a plain solve of the sketch
      // without helpers, started at the plan's positions (already a solution of it, so it converges at once).
      const own = await solve(seededAt(request, r));
      if (own.status === 'solved' || own.status === 'redundant') {
        return { ...own, points: r.points, radii: r.radii };
      }
    }
  }
  return solve(request);
}
