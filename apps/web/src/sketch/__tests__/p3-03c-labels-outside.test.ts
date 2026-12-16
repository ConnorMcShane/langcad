// P3-03c: a size's default label sits outside the shape, whatever order its points were picked in and whichever side of the
// sketch the size is on. The plate is 60 x 40: x from -30 to 30, y from -20 to 20, with the four corners and four lines.
import { describe, expect, it } from 'vitest';
import { resolveSketch } from '../geometry/resolve';
import { dimensionGraphics } from '../geometry/dimensions';
import type { SketchConstraint, SketchConstraintKind, SketchEntity } from '../model/types';

const plate: SketchEntity[] = [
  { id: 'a', kind: 'point', x: -30, y: -20 },
  { id: 'b', kind: 'point', x: 30, y: -20 },
  { id: 'c', kind: 'point', x: 30, y: 20 },
  { id: 'd', kind: 'point', x: -30, y: 20 },
  { id: 'bottom', kind: 'line', start: 'a', end: 'b' },
  { id: 'right', kind: 'line', start: 'b', end: 'c' },
  { id: 'top', kind: 'line', start: 'c', end: 'd' },
  { id: 'left', kind: 'line', start: 'd', end: 'a' },
];

function c(id: string, constraint: SketchConstraintKind): SketchConstraint {
  return { id, enabled: true, constraint } as SketchConstraint;
}

const label = (constraint: SketchConstraintKind) => dimensionGraphics(resolveSketch(plate), [c('k', constraint)])[0]!.label;
const val = { expr: '60 mm' };

describe('P3-03c: size labels sit outside the shape', () => {
  it('a width picked from right to left along the bottom side is labelled below the plate, not across it', () => {
    const p = label({ kind: 'distance', a: { entity: 'b', point: 'self' }, b: { entity: 'a', point: 'self' }, value: val });
    expect(p.y).toBeLessThan(-20);
  });

  it('the width of the plate picked from left to right along the bottom side is labelled below the plate (the reported case)', () => {
    const p = label({ kind: 'distance', a: { entity: 'a', point: 'self' }, b: { entity: 'b', point: 'self' }, value: val });
    expect(p.y).toBeLessThan(-20);
  });

  it('the width picked from right to left along the top side is labelled above the plate', () => {
    const p = label({ kind: 'distance', a: { entity: 'c', point: 'self' }, b: { entity: 'd', point: 'self' }, value: val });
    expect(p.y).toBeGreaterThan(20);
  });

  it('a width picked from left to right along the top side is labelled above the plate', () => {
    const p = label({ kind: 'distance', a: { entity: 'd', point: 'self' }, b: { entity: 'c', point: 'self' }, value: val });
    expect(p.y).toBeGreaterThan(20);
  });

  it('a horizontal size on the top side is labelled above the plate', () => {
    const p = label({ kind: 'horizontalDistance', a: { entity: 'd', point: 'self' }, b: { entity: 'c', point: 'self' }, value: val });
    expect(p.y).toBeGreaterThan(20);
  });

  it('a horizontal size on the bottom side is labelled below the plate', () => {
    const p = label({ kind: 'horizontalDistance', a: { entity: 'a', point: 'self' }, b: { entity: 'b', point: 'self' }, value: val });
    expect(p.y).toBeLessThan(-20);
  });

  it('a vertical size on the left side is labelled left of the plate', () => {
    const p = label({ kind: 'verticalDistance', a: { entity: 'a', point: 'self' }, b: { entity: 'd', point: 'self' }, value: val });
    expect(p.x).toBeLessThan(-30);
  });

  it('the height between the top and bottom sides is labelled outside the plate, left or right of it', () => {
    const p = label({ kind: 'distanceBetweenLines', a: 'bottom', b: 'top', value: val });
    expect(p.x > 30 || p.x < -30 || p.y > 20 || p.y < -20).toBe(true);
  });

  it('the height across the middle of the plate (the top side starts at its middle, so the measure crosses the shape) is labelled outside it', () => {
    // The top side starts at x = 0 (as a side does after its corner is rounded), so the height is measured across the middle.
    const sk: SketchEntity[] = [
      { id: 'pa', kind: 'point', x: -30, y: -20 },
      { id: 'pb', kind: 'point', x: 30, y: -20 },
      { id: 'pc', kind: 'point', x: 0, y: 20 },
      { id: 'pd', kind: 'point', x: -30, y: 20 },
      { id: 'low', kind: 'line', start: 'pa', end: 'pb' },
      { id: 'high', kind: 'line', start: 'pc', end: 'pd' },
    ];
    const g = dimensionGraphics(resolveSketch(sk), [c('k', { kind: 'distanceBetweenLines', a: 'low', b: 'high', value: val })])[0]!;
    expect(g.label.x > 30 || g.label.x < -30 || g.label.y > 20 || g.label.y < -20).toBe(true);
  });

  it('a point-to-line size is labelled outside the plate', () => {
    const p = label({ kind: 'distanceToLine', a: { entity: 'c', point: 'self' }, line: 'left', value: val });
    expect(p.x > 30 || p.x < -30 || p.y > 20 || p.y < -20).toBe(true);
  });
});
