// Extrude to a plane (P7-00 stub): the extent `toPlane` of an extrude. The range it gives is not built yet, so the extrude
// fails with NOT_BUILT_YET. The extent is called from extrudeRange in features.ts; this file is the place to build it.
import { fail } from '../features';

export function toPlaneRange(): never {
  throw fail('NOT_BUILT_YET', 'Extrude to a plane is not built yet.');
}
