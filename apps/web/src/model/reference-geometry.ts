import type { StandardView, Vec3 } from '../viewport/camera-math';

/**
 * Reference geometry of the empty part: the origin and the three origin planes.
 * This is static domain data with no rendering code. The viewport and the
 * feature tree both read it, so the two can never disagree about what exists.
 */

export const ORIGIN_ID = 'origin';
export type ReferenceId = 'origin' | 'plane-xy' | 'plane-xz' | 'plane-yz';

/**
 * A right-handed sketch frame. `x` and `y` are the in-plane axes and `normal`
 * is the sketch normal, so that x cross y = normal. The frame is stored in full
 * so that sketches and views never have to re-derive a sign.
 */
export interface SketchFrame {
  x: Vec3;
  y: Vec3;
  normal: Vec3;
}

export interface ReferencePlaneDef {
  id: Exclude<ReferenceId, 'origin'>;
  /** Onshape-style label used in the feature tree. */
  label: string;
  /** Plane name, e.g. "XY". */
  plane: 'XY' | 'XZ' | 'YZ';
  frame: SketchFrame;
  /** Standard view that looks straight at the plane, with +x to the right and +y up. */
  view: StandardView;
}

/**
 * Each frame is seen from its named view: Top looks down from +Z, Front looks
 * from -Y (so its normal is -Y), Right looks from +X. In every case +x is to the
 * right on screen and +y is up.
 */
export const REFERENCE_PLANES: readonly ReferencePlaneDef[] = [
  {
    id: 'plane-xy',
    label: 'Top',
    plane: 'XY',
    frame: { x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] },
    view: 'top',
  },
  {
    id: 'plane-xz',
    label: 'Front',
    plane: 'XZ',
    frame: { x: [1, 0, 0], y: [0, 0, 1], normal: [0, -1, 0] },
    view: 'front',
  },
  {
    id: 'plane-yz',
    label: 'Right',
    plane: 'YZ',
    frame: { x: [0, 1, 0], y: [0, 0, 1], normal: [1, 0, 0] },
    view: 'right',
  },
];

/** Edge length of each drawn origin plane, in model units (mm). */
export const ORIGIN_PLANE_SIZE = 100;
/** Half-length of each drawn origin axis, in model units (mm). */
export const ORIGIN_AXIS_HALF_LENGTH = 60;

export function findReferencePlane(id: ReferenceId): ReferencePlaneDef | undefined {
  return REFERENCE_PLANES.find((p) => p.id === id);
}

/** Radius of the sphere that frames the empty part, used by "fit view" when nothing is modelled. */
export const EMPTY_PART_FIT_RADIUS = ORIGIN_PLANE_SIZE * Math.SQRT1_2 * 1.1;
