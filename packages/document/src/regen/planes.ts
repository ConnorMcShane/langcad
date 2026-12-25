// Where a sketch lies: the frame of an origin plane, a helper plane or a flat face, and the step that makes a helper plane.

import {
  ANGLE,
  LENGTH,
  offsetFrame,
  ORIGIN_FRAMES,
  type PlaneFrame,
  type PlaneRef,
  type ReferencePlaneFeature,
  type ReferencePlaneSpec,
  type V3,
} from '@cad/language';
import { axisFromRef, trackedForRef } from './axis';
import { moveFrame, rotation } from './transforms';
import { FACE_MESSAGES, type FacePlaneRef, resolveFaceForSketch } from './face-plane';
import { type EvalContext, fail, FeatureFailure, type Outcome, refuseUnsewn, scalar, unsupported } from './step-context';

// ---------- sketches ----------

const ORIGIN_PLANES = ORIGIN_FRAMES;

export function planeFrame(plane: PlaneRef, ctx: EvalContext): PlaneFrame {
  switch (plane.kind) {
    case 'origin':
      return ORIGIN_PLANES[plane.plane];
    case 'referencePlane': {
      const frame = ctx.upstream(plane.featureId)?.frame;
      if (!frame) throw fail('PLANE_UNAVAILABLE', `reference plane ${plane.featureId} is not available`);
      return frame;
    }
    case 'face':
      return faceSketchFrame(plane, ctx);
  }
}

/**
 * The frame of a sketch on a face: the body as the sketch sees it (after the features before it), the face by its
 * provenance key, and the frame rule in ./face-plane.ts. A refusal is an ordinary error on the sketch, and the features
 * that depend on the sketch are blocked, as for any failed feature.
 */
function faceSketchFrame(plane: FacePlaneRef, ctx: EvalContext): PlaneFrame {
  const body = ctx.bodyFor(plane.target);
  if (!body) throw fail('NO_TARGET_BODY', FACE_MESSAGES.lost);
  refuseUnsewn(body, 'A sketch on this face');
  const r = resolveFaceForSketch(plane.face, body.tracked, plane.xAxis);
  if (!r.ok) throw new FeatureFailure({ state: 'error', code: r.code, message: r.message });
  return r.frame;
}

// ---------- reference planes ----------

export function evalReferencePlane(f: ReferencePlaneFeature, ctx: EvalContext): Outcome {
  const spec = f.spec;
  if (spec.method === 'offset') {
    const base = planeFrame(spec.base, ctx);
    const distance = scalar(spec.distance, LENGTH, ctx.values);
    return { state: { state: 'ok' }, out: { bodies: new Map(), frame: offsetFrame(base, distance) } };
  }
  if (spec.method === 'angle') return evalAngledPlane(f, spec, ctx);
  throw unsupported(`reference plane ${spec.method}`);
}

/**
 * An angled plane: the base turned by `angle` about the axis (right-hand rule). The new plane contains the axis, so its
 * origin is the axis point nearest the base origin. The axis must be parallel to the base, or the turn has no plane.
 */
function evalAngledPlane(f: ReferencePlaneFeature, spec: Extract<ReferencePlaneSpec, { method: 'angle' }>, ctx: EvalContext): Outcome {
  const owner = `plane "${f.name}"`;
  const base = planeFrame(spec.base, ctx);
  const axisRef = spec.axis;
  const topo = axisRef.kind === 'edge' ? axisRef.edge : axisRef.kind === 'cylinder' ? axisRef.face : undefined;
  const tracked = topo ? trackedForRef(topo, ctx) : undefined;
  if (topo && !tracked) throw fail('AXIS_LOST', `${owner}: the ${axisRef.kind === 'edge' ? 'edge' : 'face'} it turns about is not in the model any more. Pick it again.`);
  const axis = axisFromRef(axisRef, owner, tracked, ctx);
  const angle = scalar(spec.angle, ANGLE, ctx.values);
  if (Math.abs(angle) < 1e-12) throw fail('ANGLE_ZERO', `${owner}: the angle must not be zero`);
  const n = base.normal;
  const along = n[0] * axis.dir[0] + n[1] * axis.dir[1] + n[2] * axis.dir[2];
  if (Math.abs(along) > 1e-6) throw fail('ANGLE_AXIS_NOT_PARALLEL', `${owner}: its axis must lie parallel to the plane it is measured from`);
  const moved = moveFrame(base, rotation(axis.point, axis.dir, angle));
  const rel: V3 = [base.origin[0] - axis.point[0], base.origin[1] - axis.point[1], base.origin[2] - axis.point[2]];
  const d = rel[0] * axis.dir[0] + rel[1] * axis.dir[1] + rel[2] * axis.dir[2];
  const origin: V3 = [axis.point[0] + axis.dir[0] * d, axis.point[1] + axis.dir[1] * d, axis.point[2] + axis.dir[2] * d];
  return { state: { state: 'ok' }, out: { bodies: new Map(), frame: { origin, xDir: moved.xDir, normal: moved.normal } } };
}
