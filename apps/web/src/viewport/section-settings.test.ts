import { describe, expect, it } from 'vitest';
import { INITIAL_SECTION } from '../state/workspace-store';
import { sectionPlaneFor } from './section-settings';
import { clippingPlaneFor } from './section';

describe('sectionPlaneFor', () => {
  it('is null while the section is off', () => {
    expect(sectionPlaneFor(INITIAL_SECTION)).toBeNull();
  });

  it('keeps the side below the plane along the axis when not flipped', () => {
    expect(sectionPlaneFor({ ...INITIAL_SECTION, enabled: true, axis: 'x', offset: 4 })).toEqual({
      normal: [1, 0, 0],
      offset: 4,
    });
  });

  it('keeps the other side when flipped, by negating normal and offset', () => {
    expect(sectionPlaneFor({ ...INITIAL_SECTION, enabled: true, axis: 'z', offset: 4, flipped: true })).toEqual({
      normal: [0, 0, -1],
      offset: -4,
    });
  });

  it('produces a three.js plane that keeps exactly the kept side', () => {
    const section = sectionPlaneFor({ ...INITIAL_SECTION, enabled: true, axis: 'y', offset: 2 })!;
    const plane = clippingPlaneFor(section);
    // Three keeps points with normal·p + constant >= 0. Kept points are at y <= 2.
    expect(plane.distanceToPoint({ x: 0, y: 1, z: 0 } as never)).toBeGreaterThan(0);
    expect(plane.distanceToPoint({ x: 0, y: 3, z: 0 } as never)).toBeLessThan(0);
  });
});
