import { describe, expect, it } from 'vitest';
import { cameraBasis, cross, stateForView, type Vec3 } from '../viewport/camera-math';
import { REFERENCE_PLANES } from './reference-geometry';

const close = (a: Vec3, b: Vec3, eps = 2e-3) => {
  for (let i = 0; i < 3; i++) expect(Math.abs(a[i]! - b[i]!)).toBeLessThan(eps);
};

describe('reference plane frames', () => {
  it('stores the expected frame for each plane', () => {
    const frames = Object.fromEntries(REFERENCE_PLANES.map((p) => [p.id, p.frame]));
    expect(frames['plane-xy']).toEqual({ x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] });
    expect(frames['plane-xz']).toEqual({ x: [1, 0, 0], y: [0, 0, 1], normal: [0, -1, 0] });
    expect(frames['plane-yz']).toEqual({ x: [0, 1, 0], y: [0, 0, 1], normal: [1, 0, 0] });
  });

  it('is right-handed for every plane: x cross y equals the normal', () => {
    for (const p of REFERENCE_PLANES) {
      close(cross(p.frame.x, p.frame.y), p.frame.normal, 1e-12);
    }
  });

  it('has unit, mutually perpendicular axes', () => {
    for (const p of REFERENCE_PLANES) {
      const { x, y, normal } = p.frame;
      for (const v of [x, y, normal]) expect(Math.hypot(...v)).toBeCloseTo(1, 12);
      expect(x[0] * y[0] + x[1] * y[1] + x[2] * y[2]).toBeCloseTo(0, 12);
    }
  });

  it('shows +x to the right and +y up in the named view of each plane', () => {
    for (const p of REFERENCE_PLANES) {
      const s = stateForView(p.view, [0, 0, 0], 100);
      const basis = cameraBasis(s.azimuth, s.polar);
      close(basis.right, p.frame.x);
      close(basis.up, p.frame.y);
    }
  });

  it('looks at each plane from its normal side: the view direction is the normal', () => {
    for (const p of REFERENCE_PLANES) {
      const s = stateForView(p.view, [0, 0, 0], 100);
      const basis = cameraBasis(s.azimuth, s.polar);
      close(basis.back, p.frame.normal);
    }
  });
});
