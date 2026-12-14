import type { StandardView, Vec3 } from '../viewport/camera-math';

/**
 * Reference geometry of the empty part: the origin and the three origin planes.
 * This is static domain data with no rendering code. The viewport and the
 * feature tree both read it, so the two can never disagree about what exists.
 */

export const ORIGIN_ID = 'origin';
export type ReferenceId = 'origin' | 'plane-xy' | 'plane-xz' | 'plane-yz';

export interface ReferencePlaneDef {
  id: Exclude<ReferenceId, 'origin'>;
  /** Onshape-style label used in the feature tree. */
  label: string;
  /** Plane name, e.g. "XY". */
  plane: 'XY' | 'XZ' | 'YZ';
  normal: Vec3;
  /** Standard view that looks straight at the plane. */
  view: StandardView;
  /** RGB colour as 0xRRGGBB. The colour matches the axis along the normal. */
  color: number;
}

export const REFERENCE_PLANES: readonly ReferencePlaneDef[] = [
  { id: 'plane-xy', label: 'Top', plane: 'XY', normal: [0, 0, 1], view: 'top', color: 0x3b82f6 },
  { id: 'plane-xz', label: 'Front', plane: 'XZ', normal: [0, 1, 0], view: 'front', color: 0x22c55e },
  { id: 'plane-yz', label: 'Right', plane: 'YZ', normal: [1, 0, 0], view: 'right', color: 0xef4444 },
];

export const AXIS_COLORS = {
  x: 0xef4444,
  y: 0x22c55e,
  z: 0x3b82f6,
} as const;

/** Edge length of each drawn origin plane, in model units (mm). */
export const ORIGIN_PLANE_SIZE = 100;
/** Half-length of each drawn origin axis, in model units (mm). */
export const ORIGIN_AXIS_HALF_LENGTH = 60;

export function findReferencePlane(id: ReferenceId): ReferencePlaneDef | undefined {
  return REFERENCE_PLANES.find((p) => p.id === id);
}

/** Radius of the sphere that frames the empty part, used by "fit view" when nothing is modelled. */
export const EMPTY_PART_FIT_RADIUS = ORIGIN_PLANE_SIZE * Math.SQRT1_2 * 1.1;
