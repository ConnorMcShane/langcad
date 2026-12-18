import { cameraBasis, cross, normalize, type Vec3 } from './camera-math';

/**
 * View cube geometry and orientation maths. Pure, so it is unit tested.
 *
 * The cube is drawn in world coordinates (Z up) inside a DOM element. Its
 * rotation is the world-to-view rotation with the Y row flipped, because CSS y
 * points down, and with no translation, so the cube stays centred. Each clickable
 * region (6 faces, 12 edges, 8 corners) is a small plate placed on the cube surface.
 */
export type Rows3 = readonly [Vec3, Vec3, Vec3];

/** Half the cube edge, in CSS pixels. */
export const CUBE_HALF = 32;
/** Thickness of the edge and corner hot zones, in CSS pixels. */
const HOT_ZONE = 14;
/** Length of an edge hot zone, leaving room for the corners at each end. */
const EDGE_LENGTH = 2 * CUBE_HALF - 2 * HOT_ZONE;
/**
 * How far an edge or corner plate stands off the cube surface, along its normal, in CSS pixels. Face plates cover their
 * whole square out to the rim, so the rim plates must lift off the surface to sit in front of the face corners they
 * overlap. Together with the lift, every region's hit area is its own, whatever the depth-sort of the browser does.
 */
const RIM_LIFT = 2;

export type CubeRegionKind = 'face' | 'edge' | 'corner';

export interface CubeRegion {
  /** Stable id used for test ids, e.g. "top", "top-front", "top-front-right". */
  key: string;
  /** Human label, e.g. "Top front right". */
  label: string;
  kind: CubeRegionKind;
  /** Unit direction from the target to the camera when this region is clicked. */
  direction: Vec3;
  /** Plate centre on the cube surface, relative to the cube centre. */
  center: Vec3;
  /** Plate size in CSS pixels, along its first and second tangent. */
  width: number;
  height: number;
  /** CSS matrix3d placing the plate on the cube surface, facing outwards. */
  transform: string;
}

const AXES = ['x', 'y', 'z'] as const;

/** Name of each signed side of each axis: index 0 is the negative side. */
const SIDE_NAMES: Record<'x' | 'y' | 'z', readonly [string, string]> = {
  x: ['Left', 'Right'],
  y: ['Front', 'Back'],
  z: ['Bottom', 'Top'],
};

export function cubeRotationRows(azimuth: number, polar: number): Rows3 {
  const { right, up, back } = cameraBasis(azimuth, polar);
  // View space: x = right, y = up (flipped for CSS), z = towards viewer.
  return [right, [-up[0], -up[1], -up[2]], back];
}

/** Serialises a 3x3 rotation (rows) as a CSS matrix3d() string. */
export function toCssMatrix3d(rows: Rows3): string {
  // matrix3d takes column-major values: column j is (rows[0][j], rows[1][j], rows[2][j], 0).
  const [r0, r1, r2] = rows;
  const values = [r0[0], r1[0], r2[0], 0, r0[1], r1[1], r2[1], 0, r0[2], r1[2], r2[2], 0, 0, 0, 0, 1];
  return `matrix3d(${values.map(formatCssNumber).join(',')})`;
}

/**
 * Builds a matrix3d that places a plate at `center` with its normal along `normal`.
 * `tangent` is the plate's first in-plane axis (text reads along it). It must not be parallel to `normal`.
 * The second axis is -(normal x tangent), so CSS' downward y maps to the cube's "down" and
 * text reads upright when the plate faces the camera.
 */
export function plateTransform(tangent: Vec3, normal: Vec3, center: Vec3): string {
  const n = normalize(normal);
  const t1 = normalize(withoutComponent(tangent, n));
  const t2 = scale(cross(n, t1), -1);
  const values = [
    t1[0], t1[1], t1[2], 0,
    t2[0], t2[1], t2[2], 0,
    n[0], n[1], n[2], 0,
    center[0], center[1], center[2], 1,
  ];
  return `matrix3d(${values.map(formatCssNumber).join(',')})`;
}

function scale(v: Vec3, k: number): Vec3 {
  return [v[0] * k, v[1] * k, v[2] * k];
}

/** Removes the component of v along unit n. */
function withoutComponent(v: Vec3, n: Vec3): Vec3 {
  const d = v[0] * n[0] + v[1] * n[1] + v[2] * n[2];
  return [v[0] - d * n[0], v[1] - d * n[1], v[2] - d * n[2]];
}

/**
 * Screen-right direction for each face's label, when the face is seen from outside
 * with Z up. Text then reads upright (Top: X right, Y up; Front: X right, Z up, and so on).
 */
type FaceName = 'top' | 'bottom' | 'front' | 'back' | 'right' | 'left';

const FACE_TEXT_RIGHT: Record<FaceName, Vec3> = {
  top: [1, 0, 0],
  bottom: [1, 0, 0],
  front: [1, 0, 0],
  back: [-1, 0, 0],
  right: [0, 1, 0],
  left: [0, -1, 0],
};

function faceKey(signed: Sign3): FaceName {
  const [x, y, z] = signed;
  if (z === 1) return 'top';
  if (z === -1) return 'bottom';
  if (y === -1) return 'front';
  if (y === 1) return 'back';
  if (x === 1) return 'right';
  return 'left';
}

/** Every clickable region of the cube: 6 faces, 12 edges and 8 corners. */
export function buildCubeRegions(half = CUBE_HALF): CubeRegion[] {
  const regions: CubeRegion[] = [];
  const signs: (-1 | 0 | 1)[] = [-1, 0, 1];
  for (const sx of signs) {
    for (const sy of signs) {
      for (const sz of signs) {
        const signed: Sign3 = [sx, sy, sz];
        const nonZero = signed.filter((s) => s !== 0).length;
        if (nonZero === 0) continue;
        regions.push(regionFor(signed, nonZero, half));
      }
    }
  }
  return regions;
}

type Sign3 = readonly [-1 | 0 | 1, -1 | 0 | 1, -1 | 0 | 1];

function regionFor(signed: Sign3, nonZero: number, half: number): CubeRegion {
  // Names read Top, Front, Right: vertical first, matching how the cube is usually described.
  const order = [2, 1, 0] as const;
  const present = order
    .filter((axisIndex) => signed[axisIndex] !== 0)
    .map((axisIndex) => SIDE_NAMES[AXES[axisIndex]][signed[axisIndex] === 1 ? 1 : 0]);

  const kind: CubeRegionKind = nonZero === 1 ? 'face' : nonZero === 2 ? 'edge' : 'corner';
  const direction = normalize([signed[0], signed[1], signed[2]]);
  const center: Vec3 = [signed[0] * half, signed[1] * half, signed[2] * half];

  // The plate's first tangent. A face needs a tangent that is not along its normal.
  // An edge runs along its zero axis. A corner can use any tangent.
  let tangent: Vec3;
  let width: number;
  let height: number;
  let lift = 0;
  if (kind === 'face') {
    tangent = FACE_TEXT_RIGHT[faceKey(signed)];
    // A face covers its whole square, out to the rim, so adjacent faces meet at their shared edge and the cube reads as
    // closed. The edge and corner plates stand off the rim (see RIM_LIFT), so they sit in front of the face corners.
    width = 2 * half;
    height = 2 * half;
  } else if (kind === 'edge') {
    const zeroAxis = signed.findIndex((s) => s === 0);
    tangent = zeroAxis === 0 ? [1, 0, 0] : zeroAxis === 1 ? [0, 1, 0] : [0, 0, 1];
    width = EDGE_LENGTH;
    height = HOT_ZONE;
    lift = RIM_LIFT;
  } else {
    tangent = [1, 0, 0];
    width = HOT_ZONE;
    height = HOT_ZONE;
    lift = 2 * RIM_LIFT;
  }
  const lifted: Vec3 = [center[0] + direction[0] * lift, center[1] + direction[1] * lift, center[2] + direction[2] * lift];

  return {
    key: present.map((p) => p.toLowerCase()).join('-'),
    label: present.map((p, i) => (i === 0 ? p : p.toLowerCase())).join(' '),
    kind,
    direction,
    center: lifted,
    width,
    height,
    transform: plateTransform(tangent, direction, lifted),
  };
}

function formatCssNumber(v: number): string {
  return Math.abs(v) < 1e-9 ? '0' : Number(v.toFixed(6)).toString();
}

/** Applies rows to a point, for tests and for reasoning about the mapping. */
export function applyRows(rows: Rows3, p: Vec3): Vec3 {
  return [
    rows[0][0] * p[0] + rows[0][1] * p[1] + rows[0][2] * p[2],
    rows[1][0] * p[0] + rows[1][1] * p[1] + rows[1][2] * p[2],
    rows[2][0] * p[0] + rows[2][1] * p[1] + rows[2][2] * p[2],
  ];
}
