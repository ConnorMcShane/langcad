// The axis lines that features turn about: an origin axis, a straight edge, the axis of a cylinder or cone, or a straight line
// drawn in a sketch (P8-06). Circular patterns use them, and so do angled reference planes. One resolver, so both name an edge
// the same way: by its stable topology reference (a TopoRef, followed by provenance), never by an index. A sketch line is named
// by its sketch and entity id and is read from the sketch's placement, so it needs no body. `owner` names the feature in messages.

import { type V3 } from '../contracts/kernel';
import { fail, resolveAll, type EvalContext } from './features';
import { localToModel } from './frames';
import { type TrackedShape, type TrackedSubshape } from '../provenance/provenance';
import type { AxisRef, SketchLineAxis, TopoRef, TopoType } from '../schema/types';
import type { BodyState } from './types';
import { unit } from './transforms';

export interface Axis {
  readonly point: V3;
  readonly dir: V3;
}

/** A reference axis feature, which this build does not make yet. Kept in the schema so old files still open. */
export type AxisInput = AxisRef | { readonly kind: 'referenceAxis'; readonly featureId: string };

/**
 * The axis a reference names, in the body the feature sees. `tracked` is that body's topology. Origin axes need no body.
 * Throws a FeatureFailure with a sentence that names `owner` when the axis cannot be found or has no direction.
 */
export function axisFromRef(ref: AxisInput, owner: string, tracked: TrackedShape | undefined, ctx: Pick<EvalContext, 'resolve' | 'features' | 'upstream'>): Axis {
  if (ref.kind === 'referenceAxis') {
    throw fail('AXIS_UNSUPPORTED', `${owner} uses a reference axis, and this build has no reference axis feature yet. Use an origin axis, an edge or a cylindrical face.`);
  }
  if (ref.kind === 'originAxis') {
    const dir: V3 = ref.axis === 'X' ? [1, 0, 0] : ref.axis === 'Y' ? [0, 1, 0] : [0, 0, 1];
    return { point: [0, 0, 0], dir };
  }
  if (ref.kind === 'sketchLine') return sketchLineAxis(ref, owner, ctx);
  if (!tracked) throw fail('AXIS_LOST', `${owner}: the body for its axis is not there any more`);
  if (ref.kind === 'edge') {
    const item = trackedOf(owner, ref.edge, tracked, 'edge', ctx);
    const fp = item.fingerprint;
    if (fp.geom === 'line') {
      if (!fp.axis) throw fail('AXIS_UNKNOWN', `${owner}: the edge's direction is not known. Rebuild the model, then pick the edge again.`);
      // The midpoint of a straight edge lies on its line.
      return { point: [...fp.centroid] as V3, dir: normalised(owner, fp.axis) };
    }
    if (fp.geom === 'circle' && fp.axis && fp.location) {
      return { point: [...fp.location] as V3, dir: normalised(owner, fp.axis) };
    }
    throw fail('AXIS_NOT_STRAIGHT', `${owner}: the edge is neither a straight line nor a circle, so it gives no axis`);
  }
  const item = trackedOf(owner, ref.face, tracked, 'face', ctx);
  const fp = item.fingerprint;
  if ((fp.geom === 'cylinder' || fp.geom === 'cone') && fp.axis && fp.location) {
    return { point: [...fp.location] as V3, dir: normalised(owner, fp.axis) };
  }
  throw fail('AXIS_NOT_CYLINDRICAL', `${owner}: the face is not a cylinder or cone, so it gives no axis`);
}

/**
 * The axis of a straight sketch line, in model space: its direction is the line's own, from its start point to its end point
 * (so the sign of a turn follows the way the line was drawn), and the point is its start point. Both come from the sketch's
 * placement (its frame) and its solved end points, read from the sketch as it is now. Nothing is stored but the ids. Throws
 * AXIS_LOST when the sketch or the line is gone, and AXIS_INVALID when the line is not straight or has no direction.
 */
export function sketchLineAxis(ref: SketchLineAxis, owner: string, ctx: Pick<EvalContext, 'features' | 'upstream'>): Axis {
  const sketch = ctx.features.get(ref.sketchId);
  const out = ctx.upstream(ref.sketchId)?.sketch;
  if (!sketch || sketch.kind !== 'sketch' || !out) throw fail('AXIS_LOST', `${owner}: the sketch of its axis is not in the model any more. Pick the line again.`);
  const line = sketch.entities.find((e) => e.id === ref.lineId);
  if (!line) throw fail('AXIS_LOST', `${owner}: the line of its axis is not in its sketch any more. Pick the line again.`);
  if (line.kind !== 'line') throw fail('AXIS_INVALID', `${owner}: the sketch curve of its axis is not a straight line`);
  const p0 = out.points[line.start];
  const p1 = out.points[line.end];
  if (!p0 || !p1) throw fail('AXIS_INVALID', `${owner}: the axis line has no solved end points`);
  const point = localToModel(out.frame, [p0.x, p0.y]);
  const far = localToModel(out.frame, [p1.x, p1.y]);
  const dir = unit([far[0] - point[0], far[1] - point[1], far[2] - point[2]]);
  if (!dir) throw fail('AXIS_INVALID', `${owner}: the axis line has zero length`);
  return { point, dir };
}

/**
 * The body a topology reference was made on, as it is now: the body the referenced feature produced, as the feature
 * that uses the reference sees it. Returns the tracked topology of the first such body that still holds the reference.
 */
export function trackedForRef(ref: TopoRef, ctx: EvalContext): TrackedShape | undefined {
  const out = ctx.upstream(ref.featureId);
  if (!out) return undefined;
  for (const bodyId of out.bodies.keys()) {
    const body: BodyState | undefined = ctx.bodyFor(bodyId);
    if (!body) continue;
    try {
      resolveAll([ref], body.tracked, ctx.resolve);
      return body.tracked;
    } catch {
      // This body does not hold the reference; another may.
    }
  }
  return undefined;
}

function normalised(owner: string, v: readonly number[]): V3 {
  const u = unit([v[0]!, v[1]!, v[2]!]);
  if (!u) throw fail('AXIS_DEGENERATE', `${owner}: the axis has no direction`);
  return u;
}

function trackedOf(owner: string, ref: TopoRef, tracked: TrackedShape, kind: TopoType, ctx: Pick<EvalContext, 'resolve'>): TrackedSubshape {
  const [index] = resolveAll([ref], tracked, ctx.resolve);
  const item = tracked.items.find((i) => i.kind === kind && i.index === index);
  if (!item) throw fail('AXIS_LOST', `${owner}: the ${kind} for its axis is not in the body any more`);
  return item;
}
