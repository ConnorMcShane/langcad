/**
 * Pure camera mathematics for the Z-up viewport.
 *
 * Conventions: world +Z is up. The camera orbits a target point. Its position
 * is target + sphericalToOffset(azimuth, polar, distance), where polar is the
 * angle from +Z (0 = looking down from the top) and azimuth is measured in the
 * XY plane from +X. Nothing here imports Three.js, so it is unit tested directly.
 */

export type Vec3 = readonly [number, number, number];

export interface OrbitState {
  target: Vec3;
  azimuth: number;
  polar: number;
  distance: number;
}

export type StandardView = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' | 'iso';

/** Vertical field of view of the perspective camera, in degrees. */
export const FOV_DEG = 35;
export const FOV_RAD = (FOV_DEG * Math.PI) / 180;
/** Keeps the polar angle off the poles so the look-at basis never degenerates. */
export const POLAR_EPSILON = 1e-3;
export const MIN_DISTANCE = 0.5;
export const MAX_DISTANCE = 1e6;
/** Radians of orbit per full viewport height of drag. */
const ORBIT_TURNS_PER_HEIGHT = 2 * Math.PI;

const TWO_PI = 2 * Math.PI;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Wraps an angle into (-PI, PI]. */
export function wrapAngle(angle: number): number {
  const wrapped = ((((angle + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI) - Math.PI;
  return wrapped <= -Math.PI ? Math.PI : wrapped;
}

export function clampPolar(polar: number): number {
  return clamp(polar, POLAR_EPSILON, Math.PI - POLAR_EPSILON);
}

export function sphericalToOffset(azimuth: number, polar: number, distance: number): Vec3 {
  const s = Math.sin(polar);
  return [distance * s * Math.cos(azimuth), distance * s * Math.sin(azimuth), distance * Math.cos(polar)];
}

export function offsetToSpherical(offset: Vec3): { azimuth: number; polar: number; distance: number } {
  const [x, y, z] = offset;
  const distance = Math.hypot(x, y, z);
  if (distance === 0) return { azimuth: 0, polar: 0, distance: 0 };
  return {
    azimuth: Math.atan2(y, x),
    polar: Math.acos(clamp(z / distance, -1, 1)),
    distance,
  };
}

/** Unit vector from the target towards the camera, for a given orientation. */
export function eyeDirection(azimuth: number, polar: number): Vec3 {
  return sphericalToOffset(azimuth, polar, 1);
}

/** Camera basis for an orientation: right (xc), up (yc) and towards-viewer (zc). */
export function cameraBasis(azimuth: number, polar: number): { right: Vec3; up: Vec3; back: Vec3 } {
  const back = eyeDirection(azimuth, polar);
  // right = normalize(up_world x back) with up_world = +Z, which keeps screen-right stable.
  const rightRaw: Vec3 = [-back[1], back[0], 0];
  const len = Math.hypot(rightRaw[0], rightRaw[1]) || 1;
  const right: Vec3 = [rightRaw[0] / len, rightRaw[1] / len, 0];
  const up = cross(back, right);
  return { right, up, back };
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/** Half the visible height of the view at a given distance from the target. */
export function halfHeightAt(distance: number): number {
  return distance * Math.tan(FOV_RAD / 2);
}

/** World units covered by one screen pixel at the target depth. */
export function worldPerPixel(distance: number, viewportHeightPx: number): number {
  return (2 * halfHeightAt(distance)) / Math.max(1, viewportHeightPx);
}

export function orbitBy(state: OrbitState, dxPx: number, dyPx: number, viewportHeightPx: number): OrbitState {
  const k = ORBIT_TURNS_PER_HEIGHT / Math.max(1, viewportHeightPx);
  return {
    ...state,
    azimuth: wrapAngle(state.azimuth - dxPx * k),
    polar: clampPolar(state.polar - dyPx * k),
  };
}

export function panBy(state: OrbitState, dxPx: number, dyPx: number, viewportHeightPx: number): OrbitState {
  const { right, up } = cameraBasis(state.azimuth, state.polar);
  const s = worldPerPixel(state.distance, viewportHeightPx);
  const target: Vec3 = [
    state.target[0] + (-dxPx * right[0] + dyPx * up[0]) * s,
    state.target[1] + (-dxPx * right[1] + dyPx * up[1]) * s,
    state.target[2] + (-dxPx * right[2] + dyPx * up[2]) * s,
  ];
  return { ...state, target };
}

/**
 * Zooms by `factor` while keeping the world point `anchor` at the same screen
 * position. The camera and target move as a homothety centred on the anchor.
 */
export function zoomAbout(state: OrbitState, factor: number, anchor: Vec3): OrbitState {
  const distance = clamp(state.distance * factor, MIN_DISTANCE, MAX_DISTANCE);
  const k = distance / state.distance;
  const target: Vec3 = [
    anchor[0] + (state.target[0] - anchor[0]) * k,
    anchor[1] + (state.target[1] - anchor[1]) * k,
    anchor[2] + (state.target[2] - anchor[2]) * k,
  ];
  return { ...state, target, distance };
}

/** Maps a wheel delta to a multiplicative zoom factor. Positive delta zooms out. */
export function wheelZoomFactor(deltaY: number): number {
  return clamp(Math.exp(deltaY * 0.0015), 0.25, 4);
}

/** Distance at which a sphere of `radius` fills the view with a small margin. */
export function fitDistance(radius: number, aspect: number): number {
  const halfV = FOV_RAD / 2;
  const halfH = Math.atan(Math.tan(halfV) * Math.max(aspect, 1e-3));
  const margin = 1.15;
  const distance = (radius * margin) / Math.sin(Math.min(halfV, halfH));
  return clamp(distance, MIN_DISTANCE, MAX_DISTANCE);
}

/**
 * Camera state that looks at `target` from unit direction `dir` (target to camera).
 * Looking straight down or up keeps +X to the right, so the top view reads X right, Y up.
 */
export function stateForDirection(dir: Vec3, target: Vec3, distance: number): OrbitState {
  const n = normalize(dir);
  const { polar } = offsetToSpherical(n);
  const horizontal = Math.hypot(n[0], n[1]);
  const azimuth = horizontal < 1e-6 ? -Math.PI / 2 : Math.atan2(n[1], n[0]);
  return { target, azimuth, polar: clampPolar(polar), distance };
}

export function stateForView(view: StandardView, target: Vec3, distance: number): OrbitState {
  return stateForDirection(STANDARD_VIEW_DIRECTIONS[view], target, distance);
}

/** Unit directions from target to camera. Front looks from -Y, Right from +X, Top from +Z. */
export const STANDARD_VIEW_DIRECTIONS: Record<StandardView, Vec3> = {
  front: [0, -1, 0],
  back: [0, 1, 0],
  right: [1, 0, 0],
  left: [-1, 0, 0],
  top: [0, 0, 1],
  bottom: [0, 0, -1],
  iso: normalize([1, -1, 1]),
};

export function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

/** Interpolates an angle along the shortest arc. */
export function lerpAngle(a: number, b: number, t: number): number {
  return a + wrapAngle(b - a) * t;
}

export function easeInOutCubic(t: number): number {
  const c = clamp(t, 0, 1);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

/** Interpolates between two orbit states; azimuth follows the shortest arc. */
export function interpolateOrbit(from: OrbitState, to: OrbitState, t: number): OrbitState {
  return {
    target: lerpVec3(from.target, to.target, t),
    azimuth: lerpAngle(from.azimuth, to.azimuth, t),
    polar: lerp(from.polar, to.polar, t),
    distance: lerp(from.distance, to.distance, t),
  };
}
