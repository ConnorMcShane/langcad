import { describe, expect, it } from 'vitest';
import { resolveSketch } from '../geometry/resolve';
import { buildSnapScene } from '../snap/scene';
import { resolveSnap, SNAP_PRIORITY } from '../snap/engine';
import type { SnapKind, SnapQuery, SnapSettings } from '../snap/types';
import type { SketchEntity } from '../model/types';

const ALL: SnapKind[] = ['endpoint', 'centre', 'origin', 'intersection', 'midpoint', 'quadrant', 'tangent', 'onCurve', 'alignment', 'parallel', 'perpendicular', 'grid'];
const settings = (grid: number | null = null, enabled: SnapKind[] = ALL): SnapSettings => ({ grid, enabled: new Set(enabled) });

/** A square 0..40 with a line from (0,0) to (40,0) and a circle at (20,20) r 10. */
function fixture(): SketchEntity[] {
  return [
    { id: 'a', kind: 'point', x: 0, y: 0 },
    { id: 'b', kind: 'point', x: 40, y: 0 },
    { id: 'c', kind: 'point', x: 40, y: 40 },
    { id: 'd', kind: 'point', x: 0, y: 40 },
    { id: 'o', kind: 'point', x: 20, y: 20 },
    { id: 'l1', kind: 'line', start: 'a', end: 'b' },
    { id: 'l2', kind: 'line', start: 'b', end: 'c' },
    { id: 'l3', kind: 'line', start: 'c', end: 'd' },
    { id: 'l4', kind: 'line', start: 'd', end: 'a' },
    { id: 'k', kind: 'circle', center: 'o', radius: 10 },
  ];
}

function q(entities: SketchEntity[], cursor: { x: number; y: number }, extra: Partial<SnapQuery> = {}): ReturnType<typeof resolveSnap> {
  const sketch = resolveSketch(entities);
  return resolveSnap({
    cursor,
    tolerance: 1,
    scene: buildSnapScene(sketch),
    anchors: [],
    settings: settings(),
    suppressed: false,
    ...extra,
  });
}

describe('snap engine: each type', () => {
  it('endpoint snaps to a line end and implies coincidence', () => {
    const r = q(fixture(), { x: 0.4, y: 0.3 });
    expect(r.kind).toBe('endpoint');
    expect(r.point).toEqual({ x: 0, y: 0 });
    expect(r.implies).toEqual([{ kind: 'coincident', with: { entity: 'a', point: 'self' } }]);
  });

  it('centre snaps to a circle centre', () => {
    const r = q(fixture(), { x: 20.2, y: 19.9 });
    expect(r.kind).toBe('centre');
    expect(r.implies).toEqual([{ kind: 'coincident', with: { entity: 'o', point: 'self' } }]);
  });

  it('origin snaps to (0,0) when no sketch point is there', () => {
    const entities: SketchEntity[] = [{ id: 'p', kind: 'point', x: 0.5, y: 0.5 }];
    const r = q(entities, { x: 0.1, y: 0.1 }, { settings: settings(null, ['origin']) });
    expect(r.kind).toBe('origin');
    expect(r.implies).toEqual([{ kind: 'atOrigin' }]);
  });

  it('intersection of two lines implies on-entity for both', () => {
    const entities: SketchEntity[] = [
      { id: 'p1', kind: 'point', x: -10, y: -10 },
      { id: 'p2', kind: 'point', x: 10, y: 10 },
      { id: 'p3', kind: 'point', x: -10, y: 10 },
      { id: 'p4', kind: 'point', x: 10, y: -10 },
      { id: 'A', kind: 'line', start: 'p1', end: 'p2' },
      { id: 'B', kind: 'line', start: 'p3', end: 'p4' },
    ];
    const r = q(entities, { x: 0.2, y: -0.1 }, { settings: settings(null, ['intersection']) });
    expect(r.kind).toBe('intersection');
    expect(r.point.x).toBeCloseTo(0);
    expect(r.point.y).toBeCloseTo(0);
    expect(r.implies).toEqual([
      { kind: 'onEntity', entity: 'A' },
      { kind: 'onEntity', entity: 'B' },
    ]);
  });

  it('midpoint of a line implies midpoint', () => {
    const entities: SketchEntity[] = [
      { id: 'p', kind: 'point', x: 0, y: 0 },
      { id: 'r', kind: 'point', x: 10, y: 0 },
      { id: 'L', kind: 'line', start: 'p', end: 'r' },
    ];
    const r = q(entities, { x: 5.2, y: 0.3 }, { settings: settings(null, ['midpoint']) });
    expect(r.kind).toBe('midpoint');
    expect(r.point).toEqual({ x: 5, y: 0 });
    expect(r.implies).toEqual([{ kind: 'midpoint', line: 'L' }]);
  });

  it('quadrant of a circle lies at 0, 90, 180 or 270 degrees', () => {
    const r = q(fixture(), { x: 30.2, y: 19.8 }, { settings: settings(null, ['quadrant']) });
    expect(r.kind).toBe('quadrant');
    expect(r.point.x).toBeCloseTo(30);
    expect(r.point.y).toBeCloseTo(20);
    expect(r.implies).toEqual([{ kind: 'onEntity', entity: 'k' }]);
  });

  it('tangent point from an anchor implies tangency to the circle', () => {
    const entities: SketchEntity[] = [
      { id: 'o', kind: 'point', x: 0, y: 0 },
      { id: 'k', kind: 'circle', center: 'o', radius: 10 },
    ];
    // From (20, 0) the tangent points are at angles +-acos(10/20) = +-60 degrees.
    const t = { x: 10 * Math.cos(Math.PI / 3), y: 10 * Math.sin(Math.PI / 3) };
    const r = q(entities, { x: t.x + 0.2, y: t.y - 0.1 }, { anchors: [{ p: { x: 20, y: 0 }, ref: null }], settings: settings(null, ['tangent']) });
    expect(r.kind).toBe('tangent');
    expect(r.point.x).toBeCloseTo(t.x, 6);
    expect(r.implies).toEqual([{ kind: 'tangent', to: 'k' }]);
  });

  it('on-curve projects the cursor onto the curve', () => {
    const entities: SketchEntity[] = [
      { id: 'p', kind: 'point', x: 0, y: 0 },
      { id: 'r', kind: 'point', x: 10, y: 0 },
      { id: 'L', kind: 'line', start: 'p', end: 'r' },
    ];
    const r = q(entities, { x: 3, y: 0.5 }, { settings: settings(null, ['onCurve']) });
    expect(r.kind).toBe('onCurve');
    expect(r.point.x).toBeCloseTo(3);
    expect(r.point.y).toBeCloseTo(0);
    expect(r.implies).toEqual([{ kind: 'onEntity', entity: 'L' }]);
  });

  it('horizontal alignment with an anchor reports a horizontal relation', () => {
    const entities: SketchEntity[] = [{ id: 'p', kind: 'point', x: 0, y: 0 }];
    const r = q(entities, { x: 30, y: 0.4 }, { anchors: [{ p: { x: 0, y: 0 }, ref: { entity: 'p', point: 'self' } }], settings: settings(null, ['alignment']) });
    expect(r.kind).toBe('alignment');
    expect(r.point).toEqual({ x: 30, y: 0 });
    expect(r.implies).toEqual([{ kind: 'horizontal' }]);
    expect(r.guide).toEqual({ from: { x: 0, y: 0 }, to: { x: 30, y: 0 } });
  });

  it('vertical and horizontal alignment together give their intersection', () => {
    const entities: SketchEntity[] = [{ id: 'p', kind: 'point', x: 0, y: 0 }];
    const r = q(entities, { x: 0.3, y: 0.3 }, { anchors: [], settings: settings(null, ['alignment']) });
    expect(r.kind).toBe('alignment');
    expect(r.point).toEqual({ x: 0, y: 0 });
    // Aligned with a scene point, not with the tool's own start, so no segment relation is implied.
    expect(r.implies).toEqual([]);
  });

  it('alignment with the tool start implies horizontal and vertical', () => {
    const entities: SketchEntity[] = [{ id: 'p', kind: 'point', x: 50, y: 50 }];
    const anchor = { p: { x: 0, y: 0 }, ref: null };
    const r = q(entities, { x: 0.3, y: 0.3 }, { anchors: [anchor], settings: settings(null, ['alignment']) });
    expect(r.kind).toBe('alignment');
    expect(r.implies.map((i) => i.kind).sort()).toEqual(['horizontal', 'vertical']);
  });

  it('parallel snaps to a line through the anchor', () => {
    const entities: SketchEntity[] = [
      { id: 'p', kind: 'point', x: 0, y: 0 },
      { id: 'r', kind: 'point', x: 10, y: 10 },
      { id: 'L', kind: 'line', start: 'p', end: 'r' },
    ];
    const anchor = { p: { x: 20, y: 0 }, ref: null };
    const r = q(entities, { x: 30, y: 10.3 }, { anchors: [anchor], settings: settings(null, ['parallel']) });
    expect(r.kind).toBe('parallel');
    // Projection of the cursor onto the 45-degree line through (20, 0): 14.35 along (1, 1)/sqrt 2.
    expect(r.point.x).toBeCloseTo(30.15);
    expect(r.point.y).toBeCloseTo(10.15);
    expect(r.implies).toEqual([{ kind: 'parallel', to: 'L' }]);
  });

  it('perpendicular snaps to a line through the anchor at right angles', () => {
    const entities: SketchEntity[] = [
      { id: 'p', kind: 'point', x: 0, y: 0 },
      { id: 'r', kind: 'point', x: 10, y: 0 },
      { id: 'L', kind: 'line', start: 'p', end: 'r' },
    ];
    const anchor = { p: { x: 4, y: 0 }, ref: null };
    const r = q(entities, { x: 4.3, y: 20 }, { anchors: [anchor], settings: settings(null, ['perpendicular']) });
    expect(r.kind).toBe('perpendicular');
    expect(r.point.x).toBeCloseTo(4);
    expect(r.point.y).toBeCloseTo(20);
    expect(r.implies).toEqual([{ kind: 'perpendicular', to: 'L' }]);
  });

  it('grid snaps to the nearest node', () => {
    const r = q([], { x: 10.6, y: 19.8 }, { settings: settings(5, ['grid']) });
    expect(r.kind).toBe('grid');
    expect(r.point).toEqual({ x: 10, y: 20 });
  });
});

describe('snap engine: priority and control', () => {
  it('endpoint beats the on-curve point under the same cursor', () => {
    const r = q(fixture(), { x: 0.3, y: 0.1 });
    expect(SNAP_PRIORITY.endpoint).toBeLessThan(SNAP_PRIORITY.onCurve);
    expect(r.kind).toBe('endpoint');
  });

  it('midpoint beats the on-curve point of the same line', () => {
    const entities: SketchEntity[] = [
      { id: 'p', kind: 'point', x: 0, y: 0 },
      { id: 'r', kind: 'point', x: 10, y: 0 },
      { id: 'L', kind: 'line', start: 'p', end: 'r' },
    ];
    expect(q(entities, { x: 5.1, y: 0.1 }).kind).toBe('midpoint');
  });

  it('endpoint beats the intersection at the same place', () => {
    const entities: SketchEntity[] = [
      { id: 'p', kind: 'point', x: 0, y: 0 },
      { id: 'r', kind: 'point', x: 10, y: 0 },
      { id: 's', kind: 'point', x: 0, y: -10 },
      { id: 't', kind: 'point', x: 0, y: 10 },
      { id: 'L', kind: 'line', start: 'p', end: 'r' },
      { id: 'M', kind: 'line', start: 's', end: 't' },
    ];
    // The cursor sits on the shared end of the intersection and an endpoint is there too.
    expect(q(entities, { x: 0.1, y: 0.1 }).kind).toBe('endpoint');
  });

  it('ties go to the nearest candidate of the same priority', () => {
    const entities: SketchEntity[] = [
      { id: 'a', kind: 'point', x: 0, y: 0 },
      { id: 'b', kind: 'point', x: 1.5, y: 0 },
    ];
    expect(q(entities, { x: 1.2, y: 0 }).point).toEqual({ x: 1.5, y: 0 });
  });

  it('grid never beats alignment, and alignment never beats endpoint', () => {
    expect(SNAP_PRIORITY.grid).toBeGreaterThan(SNAP_PRIORITY.alignment);
    expect(SNAP_PRIORITY.alignment).toBeGreaterThan(SNAP_PRIORITY.endpoint);
  });

  it('suppression returns the raw cursor with no snap', () => {
    const r = q(fixture(), { x: 0.3, y: 0.1 }, { suppressed: true });
    expect(r.kind).toBe('none');
    expect(r.point).toEqual({ x: 0.3, y: 0.1 });
  });

  it('disabled kinds are skipped', () => {
    const r = q(fixture(), { x: 0.3, y: 0.1 }, { settings: settings(null, ['onCurve']) });
    expect(r.kind).toBe('onCurve');
  });

  it('nothing in reach gives a free result', () => {
    expect(q(fixture(), { x: 200, y: 200 }).kind).toBe('none');
  });
});
