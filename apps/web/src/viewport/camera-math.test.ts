import { describe, expect, it } from 'vitest';
import {
  MAX_DISTANCE,
  MIN_DISTANCE,
  POLAR_EPSILON,
  STANDARD_VIEW_DIRECTIONS,
  cameraBasis,
  clampPolar,
  easeInOutCubic,
  fitDistance,
  FOV_RAD,
  lerpAngle,
  offsetToSpherical,
  orbitBy,
  panBy,
  sphericalToOffset,
  stateForDirection,
  stateForView,
  normalize,
  wheelZoomFactor,
  wrapAngle,
  zoomAbout,
  type OrbitState,
  type Vec3,
} from './camera-math';

const near = (a: number, b: number, eps = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(eps);
const nearVec = (a: Vec3, b: Vec3, eps = 1e-6) => {
  near(a[0], b[0], eps);
  near(a[1], b[1], eps);
  near(a[2], b[2], eps);
};

const base: OrbitState = { target: [0, 0, 0], azimuth: 0.7, polar: 1.1, distance: 300 };

describe('spherical conversion', () => {
  it('round-trips an offset through azimuth, polar and distance', () => {
    const offset = sphericalToOffset(0.4, 1.2, 250);
    const s = offsetToSpherical(offset);
    near(s.azimuth, 0.4);
    near(s.polar, 1.2);
    near(s.distance, 250);
  });

  it('puts +Z at the pole, so polar 0 looks down from the top', () => {
    nearVec(sphericalToOffset(0, 0, 10), [0, 0, 10]);
  });

  it('clamps polar away from the poles', () => {
    expect(clampPolar(-5)).toBe(POLAR_EPSILON);
    expect(clampPolar(10)).toBeCloseTo(Math.PI - POLAR_EPSILON, 9);
  });
});

describe('standard views', () => {
  it('places the front camera on -Y, right on +X and top on +Z', () => {
    nearVec(STANDARD_VIEW_DIRECTIONS.front, [0, -1, 0]);
    nearVec(STANDARD_VIEW_DIRECTIONS.right, [1, 0, 0]);
    nearVec(STANDARD_VIEW_DIRECTIONS.top, [0, 0, 1]);
  });

  it('keeps the camera off the pole for the top view, so the look-at basis is valid', () => {
    const s = stateForView('top', [0, 0, 0], 200);
    expect(s.polar).toBeGreaterThanOrEqual(POLAR_EPSILON);
    expect(s.polar).toBeLessThan(0.01);
  });

  it('gives an orthonormal, right-handed basis with Z up for the front view', () => {
    const s = stateForView('front', [0, 0, 0], 200);
    const { right, up, back } = cameraBasis(s.azimuth, s.polar);
    nearVec(right, [1, 0, 0]);
    nearVec(up, [0, 0, 1]);
    nearVec(back, [0, -1, 0]);
    near(Math.hypot(...right), 1);
    near(Math.hypot(...up), 1);
  });

  it('keeps the target and distance when switching views', () => {
    const s = stateForView('iso', [5, -2, 1], 480);
    expect(s.target).toEqual([5, -2, 1]);
    expect(s.distance).toBe(480);
  });
});

describe('orbit', () => {
  it('rotates azimuth with horizontal drag and wraps into range', () => {
    const next = orbitBy(base, 100000, 0, 800);
    expect(next.azimuth).toBeGreaterThan(-Math.PI - 1e-9);
    expect(next.azimuth).toBeLessThanOrEqual(Math.PI + 1e-9);
  });

  it('never flips over the poles, however far the drag goes', () => {
    const up = orbitBy(base, 0, 1e6, 800);
    const down = orbitBy(base, 0, -1e6, 800);
    expect(up.polar).toBeGreaterThanOrEqual(POLAR_EPSILON);
    expect(down.polar).toBeLessThanOrEqual(Math.PI - POLAR_EPSILON);
  });

  it('a full viewport-height drag turns the camera by one full turn', () => {
    const next = orbitBy({ ...base, azimuth: 0 }, 0, 0, 800);
    near(next.azimuth, 0);
    const turned = orbitBy({ ...base, azimuth: 0 }, 800, 0, 800);
    near(Math.abs(wrapAngle(turned.azimuth)), Math.abs(wrapAngle(-2 * Math.PI)), 1e-6);
  });
});

describe('pan', () => {
  it('moves the target opposite to the drag in the camera plane', () => {
    // Front view: screen right is world +X, so dragging right moves the target to -X.
    const s = stateForView('front', [0, 0, 0], 300);
    const next = panBy(s, 10, 0, 600);
    expect(next.target[0]).toBeLessThan(0);
    near(next.target[1], 0);
    near(next.target[2], 0);
  });

  it('moves the target up when the pointer moves down, so the scene follows the cursor', () => {
    const s = stateForView('front', [0, 0, 0], 300);
    const next = panBy(s, 0, 10, 600);
    expect(next.target[2]).toBeGreaterThan(0);
  });

  it('scales the pan with distance, so the scene follows the cursor at any zoom', () => {
    const s = stateForView('front', [0, 0, 0], 300);
    const near1 = panBy(s, 10, 0, 600).target[0];
    const far = panBy({ ...s, distance: 600 }, 10, 0, 600).target[0];
    near(far / near1, 2, 1e-9);
  });
});

describe('zoom about cursor', () => {
  it('keeps the anchor point in the same screen direction from the camera', () => {
    const anchor: Vec3 = [30, -12, 7];
    const next = zoomAbout(base, 0.5, anchor);
    const camBefore = offsetFromTarget(base);
    const camAfter = offsetFromTarget(next);
    const before = normalise(sub(anchor, add(base.target, camBefore)));
    const after = normalise(sub(anchor, add(next.target, camAfter)));
    nearVec(before, after, 1e-9);
  });

  it('zooms in when the factor is below one', () => {
    expect(zoomAbout(base, 0.5, [0, 0, 0]).distance).toBeCloseTo(150, 9);
  });

  it('clamps the distance to the allowed range', () => {
    expect(zoomAbout(base, 1e-12, [0, 0, 0]).distance).toBe(MIN_DISTANCE);
    expect(zoomAbout(base, 1e12, [0, 0, 0]).distance).toBe(MAX_DISTANCE);
  });

  it('maps wheel deltas to a bounded multiplicative factor', () => {
    expect(wheelZoomFactor(0)).toBe(1);
    expect(wheelZoomFactor(100)).toBeGreaterThan(1);
    expect(wheelZoomFactor(-100)).toBeLessThan(1);
    expect(wheelZoomFactor(1e9)).toBe(4);
    expect(wheelZoomFactor(-1e9)).toBe(0.25);
  });
});

describe('fit distance', () => {
  it('frames a sphere so it fills the vertical field of view on a wide view', () => {
    const d = fitDistance(70, 1.6);
    near(d * Math.sin(FOV_RAD / 2), 70 * 1.15, 1e-6);
  });

  it('frames by the horizontal field of view on a tall, narrow view', () => {
    const aspect = 0.5;
    const halfH = Math.atan(Math.tan(FOV_RAD / 2) * aspect);
    const d = fitDistance(70, aspect);
    near(d * Math.sin(halfH), 70 * 1.15, 1e-6);
  });

  it('grows with the radius', () => {
    expect(fitDistance(200, 1)).toBeGreaterThan(fitDistance(100, 1));
  });
});

describe('angles and easing', () => {
  it('wraps angles into (-PI, PI]', () => {
    near(wrapAngle(3 * Math.PI), Math.PI);
    near(wrapAngle(-3 * Math.PI / 2), Math.PI / 2);
  });

  it('interpolates angles along the shortest arc', () => {
    // 3 rad to -3 rad is shorter through PI (about 0.28 rad) than through 0.
    near(lerpAngle(3, -3, 0.5), Math.PI, 1e-6);
  });

  it('eases in and out, with fixed endpoints', () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(1)).toBe(1);
    near(easeInOutCubic(0.5), 0.5);
    expect(easeInOutCubic(-2)).toBe(0);
    expect(easeInOutCubic(3)).toBe(1);
  });
});

function offsetFromTarget(s: OrbitState): Vec3 {
  return sphericalToOffset(s.azimuth, s.polar, s.distance);
}
function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}
function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function normalise(a: Vec3): Vec3 {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
}

describe('orientation from an arbitrary direction', () => {
  it('looks from a corner direction exactly as the view was asked', () => {
    const s = stateForDirection([1, -1, 1], [0, 0, 0], 200);
    const off = sphericalToOffset(s.azimuth, s.polar, 1);
    const want = normalize([1, -1, 1]);
    nearVec(off, want, 1e-9);
  });

  it('keeps the target and distance when orienting', () => {
    const s = stateForDirection([0, 1, 1], [3, 4, 5], 77);
    expect(s.target).toEqual([3, 4, 5]);
    expect(s.distance).toBe(77);
  });
});
