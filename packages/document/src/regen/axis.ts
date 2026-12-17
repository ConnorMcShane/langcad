// The axis lines that features turn about: an origin axis, a straight edge, or the axis of a cylinder or cone. Circular
// patterns use them, and so do angled reference planes. One resolver, so both name an edge the same way: by its stable
// topology reference (a TopoRef, followed by provenance), never by an index. `owner` names the feature in messages.

import { type V3 } from '../contracts/kernel';
import { fail, resolveAll, type EvalContext } from './features';
import { type TrackedShape, type TrackedSubshape } from '../provenance/provenance';
import type { AxisRef, TopoRef, TopoType } from '../schema/types';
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
export function axisFromRef(ref: AxisInput, owner: string, tracked: TrackedShape | undefined, ctx: Pick<EvalContext, 'resolve'>): Axis {
  if (ref.kind === 'referenceAxis') {
    throw fail('AXIS_UNSUPPORTED', `${owner} uses a reference axis, and this build has no reference axis feature yet. Use an origin axis, an edge or a cylindrical face.`);
  }
  if (ref.kind === 'originAxis') {
    const dir: V3 = ref.axis === 'X' ? [1, 0, 0] : ref.axis === 'Y' ? [0, 1, 0] : [0, 0, 1];
    return { point: [0, 0, 0], dir };
  }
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
