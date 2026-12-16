import { describe, expect, it } from 'vitest';
import { axisPointsAtViewer, gridLocalCentre, type GridPlaneFrame } from './sketch-plane-view';

describe('the axis that points at the viewer is hidden during a sketch', () => {
  it('on the top face, Z points at the viewer and X and Y do not', () => {
    expect(axisPointsAtViewer('z', [0, 0, 1])).toBe(true);
    expect(axisPointsAtViewer('x', [0, 0, 1])).toBe(false);
    expect(axisPointsAtViewer('y', [0, 0, 1])).toBe(false);
  });

  it('on a side face with normal -Y (Front), Y is the axis toward the viewer', () => {
    expect(axisPointsAtViewer('y', [0, -1, 0])).toBe(true);
    expect(axisPointsAtViewer('z', [0, -1, 0])).toBe(false);
  });

  it('an oblique normal (about 45 degrees) keeps every axis drawn', () => {
    const n = Math.SQRT1_2;
    expect(axisPointsAtViewer('x', [n, 0, n])).toBe(false);
    expect(axisPointsAtViewer('z', [n, 0, n])).toBe(false);
  });
});

describe('the grid lattice is measured in the sketch plane', () => {
  // A face with normal +X, from the rule: x = +Y, y = +Z, origin at (12, 0, 0).
  const plane: GridPlaneFrame = { origin: [12, 0, 0], x: [0, 1, 0], y: [0, 0, 1], normal: [1, 0, 0] };

  it('a target on the plane maps to its plane coordinates, measured from the frame origin', () => {
    const [u, v] = gridLocalCentre([12, 7, -3], plane);
    expect(u).toBeCloseTo(7, 9);
    expect(v).toBeCloseTo(-3, 9);
  });

  it('a target off the plane (along the normal) does not move the lattice coordinates', () => {
    const [u, v] = gridLocalCentre([40, 2, 5], plane);
    expect(u).toBeCloseTo(2, 9);
    expect(v).toBeCloseTo(5, 9);
  });
});
