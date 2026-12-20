// Copied edges (P8-07): a straight edge of a body, copied into a sketch as a projectedEdge (ADR-015). The edge is named by its
// TopoRef and read from the body on every build, never stored. Its two end points come from the edge's own measured geometry
// (the fingerprint: the midpoint, the direction and the length of a line), and they are projected onto the sketch's plane.
// Each copied edge's end points are then pinned to that projection, so the solver treats them as fixed, and the copied line
// joins the sketch's profiles like any other line. Only straight edges can be copied yet. Every failure names the sketch and
// says what to do; nothing is dropped silently.

import type { PlaneFrame, V2, V3 } from '../contracts/kernel';
import type { SolverConstraint, SolverEntity } from '../contracts/solver';
import type { ExtraSketchEntity, Id, SketchFeature } from '../schema/types';
import { trackedForRef } from './axis';
import { fail, resolveAll, type EvalContext } from './features';
import { yDirOf } from './frames';
import { unit } from './transforms';

/** The projection of one copied edge onto its sketch's plane, in plane-local millimetres. */
export interface CopiedEdge {
  readonly start: V2;
  readonly end: V2;
}

/** Two end points closer than this (mm) are one point. */
const SAME_POINT = 1e-6;
/** A copied edge shorter than this (mm) after projection is across the plane and gives no line. */
const MIN_PROJECTED = 1e-6;

/**
 * Reads every copied edge of a sketch from its body now and projects it onto the sketch's frame. Throws a FeatureFailure with a
 * sentence that names the sketch when a copied edge is gone, is not straight, or projects to a point.
 */
export function copiedEdgesOf(name: string, frame: PlaneFrame, extra: readonly ExtraSketchEntity[], ctx: EvalContext): Map<Id, CopiedEdge> {
  const out = new Map<Id, CopiedEdge>();
  for (const e of extra) {
    if (e.kind !== 'projectedEdge') continue;
    out.set(e.id, projectOne(name, frame, e, ctx));
  }
  return out;
}

function projectOne(name: string, frame: PlaneFrame, e: Extract<ExtraSketchEntity, { kind: 'projectedEdge' }>, ctx: EvalContext): CopiedEdge {
  const lost = () => fail('COPIED_EDGE_LOST', `The copied edge in "${name}" is not in the model any more. Copy the edge again.`);
  const tracked = trackedForRef(e.source, ctx);
  if (!tracked) throw lost();
  let index: number | undefined;
  try {
    index = resolveAll([e.source], tracked, ctx.resolve)[0];
  } catch {
    throw lost();
  }
  const item = index === undefined ? undefined : tracked.items.find((i) => i.kind === 'edge' && i.index === index);
  if (!item) throw lost();
  const fp = item.fingerprint;
  if (fp.geom !== 'line') {
    throw fail('COPIED_EDGE_NOT_STRAIGHT', `The copied edge in "${name}" is not straight. Only straight edges can be copied yet.`);
  }
  const dir = fp.axis ? unit([fp.axis[0], fp.axis[1], fp.axis[2]]) : undefined;
  if (!dir || fp.length === undefined || !(fp.length > 0)) {
    throw fail('COPIED_EDGE_UNKNOWN', `The direction or length of the copied edge in "${name}" is not known. Rebuild the model, then copy the edge again.`);
  }
  const half = fp.length / 2;
  const [cx, cy, cz] = fp.centroid;
  const a: V3 = [cx - half * dir[0], cy - half * dir[1], cz - half * dir[2]];
  const b: V3 = [cx + half * dir[0], cy + half * dir[1], cz + half * dir[2]];
  const start = toLocal(frame, a);
  const end = toLocal(frame, b);
  if (Math.hypot(end[0] - start[0], end[1] - start[1]) < MIN_PROJECTED) {
    throw fail('COPIED_EDGE_ACROSS', `The copied edge in "${name}" runs across the sketch plane, so it projects to a point. Copy an edge that lies in the plane or slants across it.`);
  }
  const from = e.range?.start ?? 0;
  const to = e.range?.end ?? 1;
  return {
    start: [start[0] + (end[0] - start[0]) * from, start[1] + (end[1] - start[1]) * from] as V2,
    end: [start[0] + (end[0] - start[0]) * to, start[1] + (end[1] - start[1]) * to] as V2,
  };
}

/** A model point in a frame's plane-local coordinates (the projection along the normal). */
export function toLocal(frame: PlaneFrame, p: V3): V2 {
  const y = yDirOf(frame);
  const d: V3 = [p[0] - frame.origin[0], p[1] - frame.origin[1], p[2] - frame.origin[2]];
  const dot = (u: readonly number[], v: readonly number[]) => u[0]! * v[0]! + u[1]! * v[1]! + u[2]! * v[2]!;
  return [dot(d, frame.xDir), dot(d, y)];
}

/**
 * The solver's view of the copied edges: each end point of a copied edge is set to its projection and pinned with a fixed
 * constraint, and the copied line joins the request between those points. `points` are the sketch's point entities with the
 * pinned coordinates. Throws a FeatureFailure when an end point is not a point of the sketch, or when two copied edges that
 * share an end point put it in two places.
 */
export function pinCopiedEdges(
  name: string,
  sketchEntities: SketchFeature['entities'],
  extra: readonly ExtraSketchEntity[],
  copied: ReadonlyMap<Id, CopiedEdge>,
): { points: SketchFeature['entities']; lines: SolverEntity[]; constraints: SolverConstraint[] } {
  const pinned = new Map<Id, V2>();
  const lines: SolverEntity[] = [];
  const constraints: SolverConstraint[] = [];
  for (const e of extra) {
    if (e.kind !== 'projectedEdge') continue;
    const c = copied.get(e.id);
    if (!c) continue;
    for (const [pid, at] of [[e.start, c.start], [e.end, c.end]] as const) {
      const prior = pinned.get(pid);
      if (prior && Math.hypot(prior[0] - at[0], prior[1] - at[1]) > SAME_POINT) {
        throw fail('COPIED_EDGE_CLASH', `The copied edges in "${name}" share an end point, but they do not meet there. Copy them again.`);
      }
      pinned.set(pid, at);
    }
    lines.push({ id: e.id, kind: 'line', start: e.start, end: e.end, ...(e.construction ? { construction: true } : {}) });
  }
  for (const [pid] of pinned) {
    if (!sketchEntities.some((s) => s.id === pid && s.kind === 'point')) {
      throw fail('COPIED_EDGE_POINTS', `An end point of a copied edge in "${name}" is not a point of the sketch. Copy the edge again.`);
    }
    constraints.push({ id: `copy-pin:${pid}`, constraint: { kind: 'fixed', point: { entity: pid, point: 'self' } } });
  }
  const points = sketchEntities.map((s) => {
    const at = s.kind === 'point' ? pinned.get(s.id) : undefined;
    return at ? { ...s, x: at[0], y: at[1] } : s;
  });
  return { points, lines, constraints };
}
