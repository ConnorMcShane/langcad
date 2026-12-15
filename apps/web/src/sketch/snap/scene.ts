/** Builds the snap scene from resolved sketch geometry. */
import type { ResolvedSketch } from '../geometry/resolve';
import type { Id } from '../model/types';
import type { PointRef, SnapCurveItem, SnapPointItem, SnapScene } from './types';

export function buildSnapScene(sketch: ResolvedSketch): SnapScene {
  const centres = new Set<Id>();
  for (const e of sketch.entities.values()) {
    if (e.kind === 'circle' || e.kind === 'arc') centres.add(e.center);
  }
  const points: SnapPointItem[] = [];
  for (const [id, p] of sketch.points) {
    const meta = sketch.pointEntities.get(id);
    if (!meta) continue;
    const isCentre = centres.has(id);
    points.push({ id, role: isCentre ? 'center' : 'self', p, isCentre, construction: meta.construction });
  }
  const curves: SnapCurveItem[] = [];
  for (const rc of sketch.curves) {
    const e = sketch.entities.get(rc.entityId);
    let ends: readonly [PointRef, PointRef] | undefined;
    if (e && e.kind === 'line') {
      ends = [
        { entity: e.start, point: 'self' },
        { entity: e.end, point: 'self' },
      ];
    }
    curves.push(ends ? { entityId: rc.entityId, curve: rc.curve, construction: rc.construction, ends } : { entityId: rc.entityId, curve: rc.curve, construction: rc.construction });
  }
  return { points, curves };
}
