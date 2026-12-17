// Extrude to a plane (P7-00): the extent `toPlane` of an extrude. The extrude itself keeps its other rules (see regen/features.ts).
import { isRecord, planeProblem, scalarProblem, type Problems } from './common';

/** Problems with an extrude's extent when it is `toPlane`. Any other extent gives none here. */
export function extentToPlaneProblems(extent: unknown): Problems {
  if (!isRecord(extent) || extent.kind !== 'toPlane') return [];
  const out: Problems = [];
  const plane = planeProblem(extent.plane, 'The plane to extrude to');
  if (plane) out.push(plane);
  if (extent.offset !== undefined) {
    const offset = scalarProblem(extent.offset, 'The offset', 'length', 'any');
    if (offset) out.push(offset);
  }
  return out;
}
