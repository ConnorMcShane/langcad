// Extrude up to a plane (P7-00 extent `toPlane`; built in P7-01). The plane is an origin plane, a reference plane or a flat
// face. The extrusion runs from the sketch plane to the plane, then `offset` further, as an extrude up to a face does.
import type { ExtrudeFeature } from '../../schema/types';
import type { PlaneFrame, V3 } from '../../contracts/kernel';
import { LENGTH } from '../../expr';
import { fail, scalar, type EvalContext } from '../features';
import { planeSpotOf } from '../plane-spot';

export function toPlaneRange(f: ExtrudeFeature, ctx: EvalContext, frame: PlaneFrame): { from: number; to: number } {
  const ext = f.extent;
  if (ext.kind !== 'toPlane') throw fail('BAD_EXTENT', 'up to a plane is the only extent this range is for');
  const owner = `extrude "${f.name}"`;
  if (f.direction.kind !== 'oneSide') throw fail('BAD_EXTENT', `${owner}: up to a plane needs a one-sided extrusion`);
  const spot = planeSpotOf(ext.plane, ctx, owner, f.id);
  const n = spot.normal;
  const along = n[0] * frame.normal[0] + n[1] * frame.normal[1] + n[2] * frame.normal[2];
  if (Math.abs(Math.abs(along) - 1) > 1e-6) {
    throw fail('PLANE_NOT_PARALLEL', `${owner}: that plane is not parallel to the sketch, so the extrusion cannot end on it. Pick a plane parallel to the sketch, or a flat face that is.`);
  }
  const offset = ext.offset ? scalar(ext.offset, LENGTH, ctx.values) : 0;
  const d: V3 = [spot.origin[0] - frame.origin[0], spot.origin[1] - frame.origin[1], spot.origin[2] - frame.origin[2]];
  const t = d[0] * frame.normal[0] + d[1] * frame.normal[1] + d[2] * frame.normal[2];
  const reach = (f.direction.flip ? -t : t) + offset;
  if (!(reach > 0)) {
    throw fail('PLANE_BEHIND', `${owner}: the extrusion would have no length: the plane is at or behind the sketch on the side it goes, or the extra distance takes it back past the sketch. Pick a plane further in front, or change the extra distance.`);
  }
  return f.direction.flip ? { from: -reach, to: 0 } : { from: 0, to: reach };
}
