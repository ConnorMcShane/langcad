import { describe, expect, it } from 'vitest';
import { applyRows, buildCubeRegions, cubeRotationRows, toCssMatrix3d, type CubeRegion } from './view-cube-math';
import { stateForDirection, stateForView, type StandardView, type Vec3 } from './camera-math';

function rowsFor(view: StandardView) {
  const s = stateForView(view, [0, 0, 0], 100);
  return cubeRotationRows(s.azimuth, s.polar);
}

const close = (a: Vec3, b: Vec3, eps = 1e-6) => {
  for (let i = 0; i < 3; i++) expect(Math.abs((a[i] ?? 0) - (b[i] ?? 0))).toBeLessThan(eps);
};

describe('view cube rotation', () => {
  it('shows world +Z upwards on screen in the front view (CSS y is down, so Z maps to -y)', () => {
    close(applyRows(rowsFor('front'), [0, 0, 1]), [0, -1, 0]);
  });

  it('points the front face (world -Y) towards the viewer', () => {
    close(applyRows(rowsFor('front'), [0, -1, 0]), [0, 0, 1]);
  });

  it('points the top face (world +Z) towards the viewer in the top view', () => {
    // The top view is clamped a hair off the pole (POLAR_EPSILON), so allow that tilt.
    close(applyRows(rowsFor('top'), [0, 0, 1]), [0, 0, 1], 2e-3);
  });

  it('keeps world +X to the right in the front view', () => {
    close(applyRows(rowsFor('front'), [1, 0, 0]), [1, 0, 0]);
  });

  it('is a proper rotation for every standard view (orthonormal rows)', () => {
    const views: StandardView[] = ['front', 'back', 'left', 'right', 'top', 'bottom', 'iso'];
    for (const v of views) {
      const rows = rowsFor(v);
      for (const r of rows) expect(Math.hypot(...r)).toBeCloseTo(1, 6);
      const dot01 = rows[0][0] * rows[1][0] + rows[0][1] * rows[1][1] + rows[0][2] * rows[1][2];
      expect(Math.abs(dot01)).toBeLessThan(1e-6);
    }
  });
});

describe('CSS matrix3d serialisation', () => {
  it('writes an identity rotation as the identity matrix3d', () => {
    const identity = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ] as const;
    expect(toCssMatrix3d(identity)).toBe('matrix3d(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1)');
  });

  it('emits exactly sixteen values in column-major order', () => {
    const css = toCssMatrix3d(rowsFor('iso'));
    const values = css.slice('matrix3d('.length, -1).split(',');
    expect(values).toHaveLength(16);
    expect(values[15]).toBe('1');
    expect(values[3]).toBe('0');
  });
});

describe('cube regions', () => {
  const regions = buildCubeRegions();

  it('has 6 faces, 12 edges and 8 corners', () => {
    const count = (kind: string) => regions.filter((r) => r.kind === kind).length;
    expect(count('face')).toBe(6);
    expect(count('edge')).toBe(12);
    expect(count('corner')).toBe(8);
    expect(regions).toHaveLength(26);
  });

  it('gives every region a unique, readable key', () => {
    const keys = regions.map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain('top');
    expect(keys).toContain('top-right');
    expect(keys).toContain('top-front-right');
  });

  it('names regions in the order Top, Front, Right', () => {
    const corner = regions.find((r) => r.key === 'top-front-right');
    expect(corner?.label).toBe('Top front right');
  });

  it('points each region direction at its surface, as a unit vector', () => {
    for (const r of regions) {
      expect(Math.hypot(...r.direction)).toBeCloseTo(1, 9);
    }
    const top = regions.find((r) => r.key === 'top');
    expect(top?.direction).toEqual([0, 0, 1]);
    const topFront = regions.find((r) => r.key === 'top-front');
    expect(topFront?.direction[1]).toBeCloseTo(-Math.SQRT1_2, 9);
    expect(topFront?.direction[2]).toBeCloseTo(Math.SQRT1_2, 9);
  });

  it('places each plate on the cube surface, outside the centre', () => {
    for (const r of regions) {
      const dot = r.center[0] * r.direction[0] + r.center[1] * r.direction[1] + r.center[2] * r.direction[2];
      expect(dot).toBeGreaterThan(0);
    }
  });

  it('gives each plate a transform whose normal column is the region direction', () => {
    for (const r of regions) {
      const values = r.transform.slice('matrix3d('.length, -1).split(',').map(Number);
      // Third column of a column-major matrix3d is the plate normal.
      const normal = [values[8]!, values[9]!, values[10]!];
      close(normal as unknown as Vec3, r.direction, 1e-5);
    }
  });
});

describe('face labels', () => {
  it('read upright for each face when the camera looks at that face', () => {
    const faces = buildCubeRegions().filter((r) => r.kind === 'face');
    expect(faces).toHaveLength(6);
    for (const face of faces) {
      const view = stateForDirection(face.direction, [0, 0, 0], 1);
      const rows = cubeRotationRows(view.azimuth, view.polar);
      const v = face.transform.slice('matrix3d('.length, -1).split(',').map(Number);
      const t1 = [v[0]!, v[1]!, v[2]!] as Vec3;
      const t2 = [v[4]!, v[5]!, v[6]!] as Vec3;
      // On screen, text-right must be +x and text-down must be +y (CSS coordinates).
      close(applyRows(rows, t1), [1, 0, 0], 2e-3);
      close(applyRows(rows, t2), [0, 1, 0], 2e-3);
    }
  });
});


/** The four corners of a plate, from its matrix3d: centre plus or minus half its width and height along its tangents. */
function plateCorners(r: { transform: string; width: number; height: number }): Vec3[] {
  const v = r.transform.slice('matrix3d('.length, -1).split(',').map(Number);
  const t1 = [v[0]!, v[1]!, v[2]!] as const;
  const t2 = [v[4]!, v[5]!, v[6]!] as const;
  const c = [v[12]!, v[13]!, v[14]!] as const;
  const corners: Vec3[] = [];
  for (const sa of [-1, 1]) {
    for (const sb of [-1, 1]) {
      corners.push([0, 1, 2].map((i) => c[i]! + (sa * r.width * t1[i]!) / 2 + (sb * r.height * t2[i]!) / 2) as unknown as Vec3);
    }
  }
  return corners;
}

describe('cube faces meet at the rim', () => {
  const faces = buildCubeRegions().filter((r) => r.kind === 'face');

  it('gives each face plate its whole square, out to the cube rim (no gap to the edges)', () => {
    // Every corner of a face lies on the rim: each of its three coordinates is at the cube's half size.
    const half = 32;
    for (const face of faces) {
      for (const corner of plateCorners(face)) {
        for (const c of corner) expect(Math.abs(Math.abs(c) - half)).toBeLessThan(1e-4);
      }
    }
  });

  it('makes every pair of adjacent faces share an edge, so the visible faces of the default view close up', () => {
    const shared = (a: CubeRegion, b: CubeRegion) => {
      const pts = plateCorners(a);
      const other = plateCorners(b);
      return pts.filter((p) => other.some((q) => q.every((c, i) => Math.abs(c - p[i]!) < 1e-4))).length;
    };
    for (let i = 0; i < faces.length; i++) {
      for (let j = i + 1; j < faces.length; j++) {
        const a = faces[i]!;
        const b = faces[j]!;
        const opposite = Math.abs(a.direction[0] * b.direction[0] + a.direction[1] * b.direction[1] + a.direction[2] * b.direction[2] + 1) < 1e-9;
        if (opposite) continue;
        expect(shared(a, b), `${a.key} and ${b.key} should share an edge`).toBe(2);
      }
    }
  });
});
