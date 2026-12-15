import { describe, expect, it } from 'vitest';
import { BufferAttribute, BufferGeometry } from 'three';
import type { MeshBVH } from 'three-mesh-bvh';
import { attachPickIndex, buildPickIndexData } from './picking/bvh-index';
import { isPointHidden, occluderOver, type EyeModel, type OcclusionQuery } from './occlusion';
import type { DisplayMesh } from './display-mesh';
import type { SectionPlane } from './section';
import { boxWithHole, BOX_HEIGHT, HOLE_RADIUS } from '../../dev/fixtures/box-hole';
import { plate, PLATE_HALF, PLATE_THICKNESS } from '../../dev/fixtures/plate';

/** Real BVHs for the meshes, built the way the viewport builds them. */
function bvhsFor(meshes: DisplayMesh[]): MeshBVH[] {
  return meshes.map((mesh) => {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(mesh.positions, 3));
    geometry.setIndex(new BufferAttribute(mesh.indices, 1));
    return attachPickIndex(geometry, buildPickIndexData(mesh.positions, mesh.indices));
  });
}

/** An orthographic eye looking along `viewDir` from `eyePos`, with the near plane `near` in front of the eye. */
function orthoEye(eyePos: [number, number, number], viewDir: [number, number, number], near = 0.1): EyeModel {
  return { perspective: false, eye: eyePos, viewDir, near };
}

function query(eye: EyeModel, chord: number, modelScale: number, section: SectionPlane | null = null): OcclusionQuery {
  return { eye, modelScale, chordTolerance: chord, section };
}

describe('isPointHidden on a 5 mm plate, orthographic (the bottom edges sit under the top face)', () => {
  const body = plate();
  const bvhs = bvhsFor([body]);
  const scene = occluderOver(() => bvhs);
  // Top view: the eye is above the plate, looking down.
  const eye = orthoEye([0, 0, 100], [0, 0, -1]);
  const q = query(eye, body.chordTolerance, PLATE_HALF);

  it('hides the back bottom edge behind the top face', () => {
    expect(isPointHidden([0, PLATE_HALF, 0], q, scene)).toBe(true);
  });

  it('shows the top edge, which is in front of nothing', () => {
    expect(isPointHidden([0, PLATE_HALF, PLATE_THICKNESS], q, scene)).toBe(false);
  });

  it('does not let a surface in front of the orthographic near plane occlude', () => {
    // The near plane sits 4 mm above the back bottom edge, so the top face (5 mm up) is in front of it and is clipped.
    const near = orthoEye([0, 0, 100], [0, 0, -1], 100 - 4);
    expect(isPointHidden([0, PLATE_HALF, 0], query(near, body.chordTolerance, PLATE_HALF), scene)).toBe(false);
  });

  it('uses the model scale for the slack, so a point 5 mm behind the top is still hidden at a huge view distance', () => {
    const far = orthoEye([0, 0, 1e5], [0, 0, -1]);
    expect(isPointHidden([0, PLATE_HALF, 0], query(far, body.chordTolerance, PLATE_HALF), scene)).toBe(true);
  });
});

describe('isPointHidden on the box with a hole, perspective', () => {
  const body = boxWithHole();
  const bvhs = bvhsFor([body]);
  const scene = occluderOver(() => bvhs);

  it('hides a bottom edge seen through the solid top', () => {
    const eye: EyeModel = { perspective: true, eye: [60, -60, 80], viewDir: [0, 0, -1], near: 0.1 };
    expect(isPointHidden([0, 20, 0], query(eye, body.chordTolerance, 20), scene)).toBe(true);
  });

  it('shows a top edge that faces the eye', () => {
    const eye: EyeModel = { perspective: true, eye: [60, -60, 80], viewDir: [0, 0, -1], near: 0.1 };
    expect(isPointHidden([0, -20, BOX_HEIGHT], query(eye, body.chordTolerance, 20), scene)).toBe(false);
  });
});

describe('isPointHidden with a section cap', () => {
  const body = boxWithHole();
  const bvhs = bvhsFor([body]);
  const scene = occluderOver(() => bvhs);
  // Keep z <= 10. Look straight down from above, so the cut is seen from the removed side.
  const section: SectionPlane = { normal: [0, 0, 1], offset: 10 };
  const eye = orthoEye([0, 0, 200], [0, 0, -1]);

  it('hides a point in the solid wall behind the cap, where the cut passes through material', () => {
    expect(isPointHidden([14, 0, 0], query(eye, body.chordTolerance, 20, section), scene)).toBe(true);
  });

  it('does not cap the hole, so a point seen through the hole stays visible', () => {
    expect(isPointHidden([0, 0, 0], query(eye, body.chordTolerance, 20, section), scene)).toBe(false);
    expect(isPointHidden([0, 0, 0], query(eye, body.chordTolerance, 20, null), scene)).toBe(false);
  });

  it('hides a point behind the solid top when there is no section', () => {
    expect(isPointHidden([14, 0, 0], query(eye, body.chordTolerance, 20, null), scene)).toBe(true);
  });

  it('keeps a point at the kept side of the cut when nothing is between it and the eye', () => {
    // Cut at z = 10, and the point is on the top of the kept part at the wall.
    expect(isPointHidden([14, 0, 10], query(eye, body.chordTolerance, 20, section), scene)).toBe(false);
  });

  it('is consistent with the hole radius used by the fixture', () => {
    expect(HOLE_RADIUS).toBeLessThan(14);
  });
});
