import { describe, expect, it } from 'vitest';
import { cameraBasis, stateForDirection } from '../../viewport/camera-math';
import { frameFromReferencePlane, isValidFrame, planeToWorld, rayToPlane, worldToPlane } from '../plane/frame';
import { sketchViewState } from '../camera/sketch-camera';

const PLANES = ['plane-xy', 'plane-xz', 'plane-yz'] as const;

describe('sketch plane frames', () => {
  it.each(PLANES)('%s is an orthonormal right-handed frame', (id) => {
    expect(isValidFrame(frameFromReferencePlane(id))).toBe(true);
  });

  it.each(PLANES)('%s maps plane coordinates to world and back', (id) => {
    const f = frameFromReferencePlane(id, [5, -2, 3]);
    const w = planeToWorld(f, { x: 7, y: 11 });
    const back = worldToPlane(f, w);
    expect(back.x).toBeCloseTo(7);
    expect(back.y).toBeCloseTo(11);
  });

  it('a ray hits the top plane at its plane coordinates', () => {
    const f = frameFromReferencePlane('plane-xy');
    const hit = rayToPlane(f, [10, 20, 50], [0, 0, -1]);
    expect(hit?.point.x).toBeCloseTo(10);
    expect(hit?.point.y).toBeCloseTo(20);
  });

  it('a ray pointing away from the plane misses', () => {
    expect(rayToPlane(frameFromReferencePlane('plane-xy'), [0, 0, 10], [0, 0, 1])).toBeNull();
  });
});

describe('sketch camera looks straight at each plane with +x right and +y up', () => {
  it.each(PLANES)('%s', (id) => {
    const f = frameFromReferencePlane(id);
    const state = sketchViewState(f, { target: [0, 0, 0], azimuth: 0.3, polar: 1.1, distance: 200 });
    const basis = cameraBasis(state.azimuth, state.polar);
    const dot = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
    // Screen right is the sketch's +x, screen up is the sketch's +y, and the viewer sits on the sketch normal.
    expect(dot(basis.right, f.x)).toBeGreaterThan(0.999);
    expect(dot(basis.up, f.y)).toBeGreaterThan(0.999);
    expect(dot(basis.back, f.normal)).toBeGreaterThan(0.999);
  });

  it('keeps the target on the plane and the distance unchanged', () => {
    const f = frameFromReferencePlane('plane-yz', [4, 0, 0]);
    const state = sketchViewState(f, { target: [30, 7, 9], azimuth: 0, polar: 0.5, distance: 123 });
    expect(state.distance).toBe(123);
    expect(state.target[0]).toBeCloseTo(4);
  });

  it('stateForDirection with the top normal is a top view (no roll)', () => {
    const s = stateForDirection([0, 0, 1], [0, 0, 0], 10);
    const b = cameraBasis(s.azimuth, s.polar);
    expect(b.right[0]).toBeGreaterThan(0.999);
  });
});
