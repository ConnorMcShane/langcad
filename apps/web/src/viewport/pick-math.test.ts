import { describe, expect, it } from 'vitest';
import { Matrix4, PerspectiveCamera, Vector3 } from 'three';
import {
  choosePick,
  clipRange,
  clipSegmentKept,
  EDGE_TOLERANCE_PX,
  isKept,
  occlusionSlack,
  pointSegment2D,
  projectToScreen,
  resolvePick,
  VERTEX_TOLERANCE_PX,
  winsPick,
} from './pick-math';
import type { ReferenceId } from '../model/reference-geometry';
import type { SelectionFilter, SelectionItem } from '../model/selection';

const ALL: SelectionFilter = { face: true, edge: true, vertex: true, body: true };

describe('projectToScreen', () => {
  it('matches Three.js projection for a perspective camera, with y down in CSS pixels', () => {
    const cam = new PerspectiveCamera(35, 1.5, 0.1, 1000);
    cam.position.set(30, -60, 40);
    cam.up.set(0, 0, 1);
    cam.lookAt(0, 0, 10);
    cam.updateMatrixWorld();
    const vp = new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).elements;
    const W = 800;
    const H = 600;
    for (const p of [[0, 0, 10], [12, -4, 3], [-20, 15, 0]] as const) {
      const ours = projectToScreen(vp, p[0], p[1], p[2], W, H);
      const v = new Vector3(p[0], p[1], p[2]).project(cam);
      expect(ours.sx).toBeCloseTo(((v.x + 1) / 2) * W, 6);
      expect(ours.sy).toBeCloseTo(((1 - v.y) / 2) * H, 6);
      expect(ours.w).toBeGreaterThan(0);
    }
  });

  it('reports points behind the camera with w <= 0', () => {
    const cam = new PerspectiveCamera(35, 1, 0.1, 1000);
    cam.position.set(0, -10, 0);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    const vp = new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).elements;
    expect(projectToScreen(vp, 0, -50, 0, 100, 100).w).toBeLessThanOrEqual(0);
  });
});

describe('pointSegment2D', () => {
  it('returns the distance to the segment interior and clamps to the ends', () => {
    const mid = pointSegment2D(5, 3, 0, 0, 10, 0);
    expect(mid.dist2).toBeCloseTo(9);
    expect(mid.t).toBeCloseTo(0.5);
    const beyond = pointSegment2D(14, 0, 0, 0, 10, 0);
    expect(beyond.t).toBe(1);
    expect(beyond.dist2).toBeCloseTo(16);
  });

  it('handles a degenerate segment', () => {
    expect(pointSegment2D(3, 4, 0, 0, 0, 0).dist2).toBeCloseTo(25);
  });
});

describe('occlusionSlack', () => {
  it('is at least twice the chord tolerance, so tessellation cannot hide an edge on its own face', () => {
    expect(occlusionSlack(0.05, 30)).toBeCloseTo(0.1);
  });

  it('scales with the model size, not with the view distance', () => {
    // A 5 mm plate in an orthographic view: the slack must stay far below its thickness.
    expect(occlusionSlack(0, 30)).toBeLessThan(0.01);
    expect(occlusionSlack(0, 1e5)).toBeCloseTo(1);
  });

  it('never returns zero', () => {
    expect(occlusionSlack(0, 0)).toBeGreaterThan(0);
  });
});

describe('clipRange (section)', () => {
  // Kept side: z <= 0. Ray along -Z from z = 10 enters the kept side at z = 0.
  it('starts a downward ray at the cut', () => {
    const r = clipRange([0, 0, 10], [0, 0, -1], [0, 0, 1], 0, 0, Infinity);
    expect(r).toEqual({ near: 10, far: Infinity });
  });

  it('ends an upward ray at the cut', () => {
    const r = clipRange([0, 0, -10], [0, 0, 1], [0, 0, 1], 0, 0, Infinity);
    expect(r).toEqual({ near: 0, far: 10 });
  });

  it('returns null for a ray that stays on the removed side', () => {
    expect(clipRange([0, 0, 10], [0, 0, 1], [0, 0, 1], 0, 0, Infinity)).toBeNull();
  });

  it('keeps the whole ray when it is entirely on the kept side and parallel to the plane', () => {
    expect(clipRange([0, 0, -5], [1, 0, 0], [0, 0, 1], 0, 0, 50)).toEqual({ near: 0, far: 50 });
  });
});

describe('clipSegmentKept', () => {
  it('keeps a segment that lies wholly on the kept side unchanged', () => {
    expect(clipSegmentKept([0, 0, -1], [5, 0, -2], [0, 0, 1], 0)).toEqual([[0, 0, -1], [5, 0, -2]]);
  });

  it('drops a segment that lies wholly on the removed side', () => {
    expect(clipSegmentKept([0, 0, 1], [5, 0, 2], [0, 0, 1], 0)).toBeNull();
  });

  it('trims a segment that crosses the cut to its kept part', () => {
    const out = clipSegmentKept([0, 0, 10], [0, 0, -10], [0, 0, 1], 0);
    expect(out).toEqual([[0, 0, 0], [0, 0, -10]]);
  });

  it('trims from the other end when the removed end is the second point', () => {
    const out = clipSegmentKept([0, 0, -10], [0, 0, 10], [0, 0, 1], 0);
    expect(out).toEqual([[0, 0, -10], [0, 0, 0]]);
  });
});

describe('isKept', () => {
  it('keeps points on or below the offset along the normal', () => {
    expect(isKept([0, 0, 4], [0, 0, 1], 5)).toBe(true);
    expect(isKept([0, 0, 6], [0, 0, 1], 5)).toBe(false);
  });
});

describe('resolvePick priority', () => {
  const candidates = {
    vertex: { kind: 'vertex' as const, bodyId: 'b', index: 1 },
    edge: { kind: 'edge' as const, bodyId: 'b', index: 2 },
    face: { kind: 'face' as const, bodyId: 'b', index: 3 },
    bodyId: 'b',
  };

  it('prefers vertex, then edge, then face, then body', () => {
    expect(resolvePick(candidates, ALL)).toEqual(candidates.vertex);
    expect(resolvePick({ ...candidates, vertex: null }, ALL)).toEqual(candidates.edge);
    expect(resolvePick({ ...candidates, vertex: null, edge: null }, ALL)).toEqual(candidates.face);
    expect(resolvePick({ ...candidates, vertex: null, edge: null, face: null }, ALL)).toEqual({ kind: 'body', bodyId: 'b' });
  });

  it('skips a kind that the filter disables, so a click falls through to the face behind an edge', () => {
    expect(resolvePick(candidates, { ...ALL, vertex: false, edge: false })).toEqual(candidates.face);
    expect(resolvePick(candidates, { face: false, edge: false, vertex: false, body: true })).toEqual({
      kind: 'body',
      bodyId: 'b',
    });
  });

  it('returns null when nothing is under the pointer', () => {
    expect(resolvePick({ vertex: null, edge: null, face: null, bodyId: null }, ALL)).toBeNull();
  });

  it('uses the documented pixel tolerances', () => {
    expect(EDGE_TOLERANCE_PX).toBe(5);
    expect(VERTEX_TOLERANCE_PX).toBe(8);
  });
});

describe('choosePick: reference planes are a fallback', () => {
  it('a body under the pointer beats a plane, even when the plane is nearer', () => {
    const face: SelectionItem = { kind: 'face', bodyId: 'f1', index: 3 };
    const plane: SelectionItem = { kind: 'reference', id: 'plane-xz' as ReferenceId };
    expect(choosePick(face, plane, true)).toBe(face);
  });

  it('a body under the pointer that the filter excludes gives null, not the plane behind it', () => {
    const plane: SelectionItem = { kind: 'reference', id: 'plane-xz' as ReferenceId };
    expect(choosePick(null, plane, true)).toBeNull();
  });

  it('with no body under the pointer, the plane is picked', () => {
    const plane: SelectionItem = { kind: 'reference', id: 'plane-xz' as ReferenceId };
    expect(choosePick(null, plane, false)).toBe(plane);
    expect(choosePick(null, null, false)).toBeNull();
  });
});

describe('winsPick', () => {
  const none = { distance: Infinity, size: Infinity };
  it('takes the nearer surface, whatever its size', () => {
    expect(winsPick({ distance: 10, size: 90 }, none, 50)).toBe(true);
    expect(winsPick({ distance: 9, size: 90 }, { distance: 10, size: 5 }, 50)).toBe(true);
    expect(winsPick({ distance: 11, size: 5 }, { distance: 10, size: 90 }, 50)).toBe(false);
  });
  it('takes the smaller body where two are level, in either order', () => {
    expect(winsPick({ distance: 10.0001, size: 5 }, { distance: 10, size: 90 }, 50)).toBe(true);
    expect(winsPick({ distance: 10, size: 90 }, { distance: 10.0001, size: 5 }, 50)).toBe(false);
  });
});
