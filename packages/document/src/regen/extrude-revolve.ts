// The two steps most parts begin with: an outline pulled along its normal, and one turned about an axis.

import { ANGLE, type Env, type ExtrudeFeature, LENGTH, type PlaneFrame, type RevolveFeature } from '@cad/language';
import type { Bounds } from '../contracts/kernel';
import { twistedRegions } from './kinds/twist';
import { sketchLineAxis, trackedForRef } from './axis';
import { unit } from './transforms';
import { toPlaneRange } from './kinds/extrude-to-plane';
import { type EvalContext, fail, type Outcome, positive, resolveAll, scalar, unsupported, whole } from './step-context';
import { selectProfiles } from './selected-profiles';
import { applyCreation, type Solid, sweepRegions } from './solids';

/**
 * The distance a through-all extrusion needs: far enough to pass every corner of the target
 * body's bounds, measured along the frame normal, plus a 1 mm margin. Computed, never fixed.
 */
export function throughAllDistance(frame: PlaneFrame, bounds: Bounds): number {
  const n = frame.normal;
  let far = 0;
  for (const x of [bounds.min[0], bounds.max[0]])
    for (const y of [bounds.min[1], bounds.max[1]])
      for (const z of [bounds.min[2], bounds.max[2]]) {
        const t = (x - frame.origin[0]) * n[0] + (y - frame.origin[1]) * n[1] + (z - frame.origin[2]) * n[2];
        far = Math.max(far, Math.abs(t));
      }
  return far + 1;
}

export function extrudeRange(f: ExtrudeFeature, env: Env, frame: PlaneFrame, throughBounds: Bounds | undefined): { from: number; to: number } {
  const dir = f.direction;
  const ext = f.extent;
  if (ext.kind === 'toFace') throw unsupported('extent to face');
  if (ext.kind === 'toPlane') throw fail('BAD_EXTENT', 'up to a plane is measured by its own range, not by a distance');
  if (ext.kind === 'throughAll') {
    if (dir.kind === 'twoSided') throw fail('BAD_EXTENT', 'through all has no second distance');
    if (throughBounds === undefined) throw fail('NO_TARGET_BODY', 'through all measures the target body, and there is none');
    const far = throughAllDistance(frame, throughBounds);
    if (dir.kind === 'symmetric') return { from: -far, to: far };
    return dir.flip ? { from: -far, to: 0 } : { from: 0, to: far };
  }
  const d1 = positive(ext.distance, LENGTH, env, 'distance');
  switch (dir.kind) {
    case 'oneSide':
      return dir.flip ? { from: -d1, to: 0 } : { from: 0, to: d1 };
    case 'symmetric':
      return { from: -d1 / 2, to: d1 / 2 };
    case 'twoSided': {
      const d2 = ext.distance2 ? scalar(ext.distance2, LENGTH, env) : 0;
      if (d2 < 0) throw fail('NON_POSITIVE', 'the second distance cannot be negative', whole(ext.distance2!.expr));
      return dir.flip ? { from: -d1, to: d2 } : { from: -d2, to: d1 };
    }
  }
}

/**
 * Up to a face: the extrusion runs from the sketch plane to a flat face parallel to it, and then `offset` further. The face
 * is found through its reference, so the extrusion follows the face when the face moves. Refused in words when the face is
 * gone, comes from a later feature, is not flat or not parallel, or leaves no length (the face is at or behind the sketch on the side it goes, and the extra distance does not bring it back in front).
 */
export function toFaceRange(f: ExtrudeFeature, ctx: EvalContext, frame: PlaneFrame): { from: number; to: number } {
  const ext = f.extent;
  if (ext.kind !== 'toFace') throw fail('BAD_EXTENT', 'up to a face is the only extent this range is for');
  const owner = `extrude "${f.name}"`;
  if (f.direction.kind !== 'oneSide') throw fail('BAD_EXTENT', `${owner}: up to a face needs a one-sided extrusion`);
  const lost = `${owner}: the face it goes up to is not in the model any more. Pick it again.`;
  // A face made by a feature after this one is not in the features above it: the document's order tells it from a gone one.
  if (!ctx.upstream(ext.face.featureId)) {
    const order = ctx.doc.features.map((x) => x.id);
    const later = order.indexOf(ext.face.featureId) > order.indexOf(f.id);
    throw later
      ? fail('FACE_LATER', `${owner}: the face it goes up to comes from a feature after this one. Pick a face made before it.`)
      : fail('FACE_LOST', lost);
  }
  const tracked = trackedForRef(ext.face, ctx);
  if (!tracked) throw fail('FACE_LOST', lost);
  const [index] = resolveAll([ext.face], tracked, ctx.resolve);
  const item = tracked.items.find((i) => i.kind === 'face' && i.index === index);
  if (!item) throw fail('FACE_LOST', lost);
  const fp = item.fingerprint;
  if (fp.geom !== 'plane' || !fp.axis || !fp.centroid) throw fail('FACE_NOT_FLAT', `${owner}: the face it goes up to is not flat. Pick a flat face or a plane.`);
  const n = unit([fp.axis[0]!, fp.axis[1]!, fp.axis[2]!]);
  if (!n) throw fail('FACE_NOT_FLAT', `${owner}: the face it goes up to has no normal`);
  const along = n[0] * frame.normal[0] + n[1] * frame.normal[1] + n[2] * frame.normal[2];
  if (Math.abs(Math.abs(along) - 1) > 1e-6) throw fail('FACE_NOT_PARALLEL', `${owner}: the face it goes up to is not parallel to the sketch`);
  // The extra distance may be negative: the extrusion then stops short of the face. Only a total length at or below zero is refused.
  const offset = ext.offset ? scalar(ext.offset, LENGTH, ctx.values) : 0;
  const t = (fp.centroid[0] - frame.origin[0]) * frame.normal[0] + (fp.centroid[1] - frame.origin[1]) * frame.normal[1] + (fp.centroid[2] - frame.origin[2]) * frame.normal[2];
  const reach = (f.direction.flip ? -t : t) + offset;
  if (!(reach > 0)) {
    throw fail('FACE_BEHIND', `${owner}: the extrusion would have no length: the face is at or behind the sketch on the side it goes, or the extra distance takes it back past the sketch. Pick a face further in front, or change the extra distance.`);
  }
  return f.direction.flip ? { from: -reach, to: 0 } : { from: 0, to: reach };
}

/** Bounds of the body an extrude or revolve will combine with, when it has one. */
function targetBoundsOf(f: ExtrudeFeature | RevolveFeature, ctx: EvalContext): Bounds | undefined {
  if (f.operation === 'newBody' || f.target === undefined) return undefined;
  return ctx.bodyFor(f.target)?.bounds;
}

export async function evalExtrude(f: ExtrudeFeature, ctx: EvalContext): Promise<Outcome> {
  const sel = selectProfiles(f.profiles, ctx);
  const range =
    f.extent.kind === 'toFace' ? toFaceRange(f, ctx, sel.frame) : f.extent.kind === 'toPlane' ? toPlaneRange(f, ctx, sel.frame) : extrudeRange(f, ctx.values, sel.frame, targetBoundsOf(f, ctx));
  const created = f.twist ? await twistedRegions(f, f.twist, sel, range, ctx) : await sweepRegions(f.id, sel.regions, ctx, (region) => ({
    op: 'extrude',
    frame: sel.frame,
    region,
    from: range.from,
    to: range.to,
  }));
  return { state: { state: 'ok' }, out: await applyCreation(f, created, ctx, sel.frame) };
}

/** The solid the revolve makes, not yet combined with a body. */
export async function revolveSolid(f: RevolveFeature, ctx: EvalContext): Promise<Solid> {
  const sel = selectProfiles(f.profiles, ctx);
  if (f.axis.sketchId !== sel.sketchId) throw fail('AXIS_SKETCH', 'the revolve axis must be a line of the profile sketch');
  // The axis is the sketch line's, read by the one resolver that Rotate uses (regen/axis.ts), so both agree (P8-06).
  const axis = sketchLineAxis(f.axis, `Revolve "${f.name}"`, ctx);
  const angle = positive(f.angle, ANGLE, ctx.values, 'angle');
  if (angle > 2 * Math.PI + 1e-9) throw fail('BAD_ANGLE', 'the revolve angle cannot exceed a full turn', whole(f.angle.expr));
  return sweepRegions(f.id, sel.regions, ctx, (region) => ({
    op: 'revolve',
    frame: sel.frame,
    region,
    axisOrigin: axis.point,
    axisDir: axis.dir,
    angle,
  }));
}

export async function evalRevolve(f: RevolveFeature, ctx: EvalContext): Promise<Outcome> {
  return { state: { state: 'ok' }, out: await applyCreation(f, await revolveSolid(f, ctx), ctx) };
}
