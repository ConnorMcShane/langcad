import type { SectionSettings } from '../state/workspace-store';
import type { SectionPlane } from './section';
import type { Vec3 } from './camera-math';

const AXES: Record<SectionSettings['axis'], Vec3> = {
  x: [1, 0, 0],
  y: [0, 1, 0],
  z: [0, 0, 1],
};

/**
 * Turns the UI's section settings into the viewport's single section plane.
 * Unflipped keeps the side below the plane along the axis. Flipped keeps the
 * other side, so the normal and the offset are both negated.
 */
export function sectionPlaneFor(settings: SectionSettings): SectionPlane | null {
  if (!settings.enabled) return null;
  const base = AXES[settings.axis];
  const sign = settings.flipped ? -1 : 1;
  // `|| 0` turns -0 into 0, so the plane compares cleanly in tests and debug output.
  return { normal: [sign * base[0] || 0, sign * base[1] || 0, sign * base[2] || 0], offset: sign * settings.offset };
}
