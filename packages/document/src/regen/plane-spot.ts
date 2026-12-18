// Where a plane is in space, for an extrude that ends on it and for a split. An origin plane and a reference plane have
// their frame. A flat face has its own plane: the face's normal, through a point on the face (not the sketch frame of a face,
// which is the foot of the model origin, ADR-012). Refusals are in words, and name the step that uses the plane.
import type { Id, PlaneRef, TopoRef } from '../schema/types';
import type { V3 } from '../contracts/kernel';
import { ORIGIN_FRAMES } from './frames';
import { fail, resolveAll, type EvalContext } from './features';
import { trackedForRef } from './axis';
import { unit } from './transforms';

export interface PlaneSpot {
  /** A point on the plane, in model millimetres. */
  readonly origin: V3;
  /** The unit normal of the plane. */
  readonly normal: V3;
}

/** A plane is given by a feature that comes after the step that uses it, or by one that is gone: both are refused in words. */
function laterOrLost(ctx: EvalContext, refId: Id, afterId: Id, owner: string, what: string): void {
  if (ctx.upstream(refId)) return;
  const order = ctx.doc.features.map((x) => x.id);
  const later = order.indexOf(refId) > order.indexOf(afterId);
  throw later
    ? fail('PLANE_LATER', `${owner}: the ${what} it goes to comes from a feature after this one. Pick one made before it.`)
    : fail('PLANE_LOST', `${owner}: the ${what} it goes to is not in the model any more. Pick it again.`);
}

/** The plane of a flat face, from its fingerprint, as the face is at this point of the tree. */
export function faceSpot(face: TopoRef, ctx: EvalContext, owner: string, afterId: Id): PlaneSpot {
  laterOrLost(ctx, face.featureId, afterId, owner, 'face');
  const lost = `${owner}: the face it goes to is not in the model any more. Pick it again.`;
  const tracked = trackedForRef(face, ctx);
  if (!tracked) throw fail('FACE_LOST', lost);
  const [index] = resolveAll([face], tracked, ctx.resolve);
  const item = tracked.items.find((i) => i.kind === 'face' && i.index === index);
  if (!item) throw fail('FACE_LOST', lost);
  const fp = item.fingerprint;
  if (fp.geom !== 'plane' || !fp.axis || !fp.centroid) {
    throw fail('FACE_NOT_FLAT', `${owner}: the face it goes to is not flat. Pick a flat face or a plane.`);
  }
  const n = unit([fp.axis[0]!, fp.axis[1]!, fp.axis[2]!]);
  if (!n) throw fail('FACE_NOT_FLAT', `${owner}: the face it goes to has no normal`);
  return { origin: [fp.centroid[0]!, fp.centroid[1]!, fp.centroid[2]!], normal: n };
}

/** The plane of a plane reference: an origin plane, a reference plane feature, or a flat face. */
export function planeSpotOf(plane: PlaneRef, ctx: EvalContext, owner: string, afterId: Id): PlaneSpot {
  switch (plane.kind) {
    case 'origin': {
      const frame = ORIGIN_FRAMES[plane.plane];
      return { origin: frame.origin, normal: frame.normal };
    }
    case 'referencePlane': {
      laterOrLost(ctx, plane.featureId, afterId, owner, 'reference plane');
      const frame = ctx.upstream(plane.featureId)?.frame;
      if (!frame) throw fail('PLANE_LOST', `${owner}: the reference plane it goes to is not in the model any more. Pick it again.`);
      return { origin: frame.origin, normal: frame.normal };
    }
    case 'face':
      return faceSpot(plane.face, ctx, owner, afterId);
  }
}
