import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { rayHitsPlaneSquare } from './reference-planes-view';

// A plane 20 mm above the origin, facing up, with x along +X and y along +Y: a 100 x 100 mm square centred on its origin.
const plane = { origin: new Vector3(0, 0, 20), x: new Vector3(1, 0, 0), y: new Vector3(0, 1, 0), normal: new Vector3(0, 0, 1) };

describe('rayHitsPlaneSquare', () => {
  it('a ray straight down through the square hits it at its distance (20 mm)', () => {
    expect(rayHitsPlaneSquare([0, 0, 0], [0, 0, 1], plane)).toBeCloseTo(20, 9);
    expect(rayHitsPlaneSquare([49, -49, 0], [0, 0, 1], plane)).toBeCloseTo(20, 9);
  });
  it('a ray outside the 100 mm square misses it', () => {
    expect(rayHitsPlaneSquare([51, 0, 0], [0, 0, 1], plane)).toBeNull();
    expect(rayHitsPlaneSquare([0, -51, 0], [0, 0, 1], plane)).toBeNull();
  });
  it('a plane behind the ray does not count, and a ray parallel to the plane misses it', () => {
    expect(rayHitsPlaneSquare([0, 0, 40], [0, 0, 1], plane)).toBeNull();
    expect(rayHitsPlaneSquare([0, 0, 0], [1, 0, 0], plane)).toBeNull();
  });
});
