// P3-03b: a size's label moves by a drag, and the offset it is given is kept with the size. The offset is measured from
// the label's default place, so the label stays with its geometry when the geometry changes. The in-memory host is the
// host the sketch tests use; the document-backed host is tested in modelling/document-sketch-host.test.ts.

import { describe, expect, it } from 'vitest';
import { frameFromReferencePlane } from '../plane/frame';
import { MemorySketchHost } from '../host/memory-host';
import { dimensionGraphics } from '../geometry/dimensions';
import { resolveSketch } from '../geometry/resolve';
import type { SketchConstraint, SketchEntity } from '../model/types';

const frame = frameFromReferencePlane('plane-xy');

/** A 100 x 60 plate with its left edge (e4) and a circle centred 10 mm from it; the size is a point to a line. */
const PLATE: SketchEntity[] = [
  { id: 'p1', kind: 'point', x: 0, y: 0 },
  { id: 'p2', kind: 'point', x: 100, y: 0 },
  { id: 'p3', kind: 'point', x: 100, y: 60 },
  { id: 'p4', kind: 'point', x: 0, y: 60 },
  { id: 'bottom', kind: 'line', start: 'p1', end: 'p2' },
  { id: 'right', kind: 'line', start: 'p2', end: 'p3' },
  { id: 'top', kind: 'line', start: 'p3', end: 'p4' },
  { id: 'left', kind: 'line', start: 'p4', end: 'p1' },
  { id: 'hc', kind: 'point', x: 10, y: 15 },
  { id: 'hole', kind: 'circle', center: 'hc', radius: 5 },
];
const SIZE: SketchConstraint = { id: 'k', enabled: true, constraint: { kind: 'distanceToLine', a: { entity: 'hc', point: 'self' }, line: 'left', value: { expr: '10 mm' } } };

function labelOf(entities: readonly SketchEntity[], constraints: readonly SketchConstraint[]) {
  const sketch = resolveSketch(entities);
  const g = dimensionGraphics(sketch, constraints).find((x) => x.constraintId === 'k');
  if (!g) throw new Error('no label');
  return g.label;
}

describe('P3-03b: size labels', () => {
  it('a stored offset moves the label from its default place by exactly that offset', () => {
    const plain = labelOf(PLATE, [SIZE]);
    const moved = labelOf(PLATE, [{ ...SIZE, labelOffset: { dx: 6, dy: -4 } }]);
    expect(moved.x - plain.x).toBeCloseTo(6, 9);
    expect(moved.y - plain.y).toBeCloseTo(-4, 9);
  });

  it('the offset stays with the geometry: when the circle moves, the label moves with it, keeping the offset', () => {
    const withOffset = [{ ...SIZE, labelOffset: { dx: 6, dy: -4 } }];
    const shifted: SketchEntity[] = PLATE.map((e) => (e.id === 'hc' ? { ...e, x: 20, y: 25 } : e));
    const before = labelOf(PLATE, withOffset);
    const after = labelOf(shifted, withOffset);
    const defaultAfter = labelOf(shifted, [SIZE]);
    expect(after.x - defaultAfter.x).toBeCloseTo(6, 9);
    expect(after.y - defaultAfter.y).toBeCloseTo(-4, 9);
    expect(after).not.toEqual(before);
  });

  it('the in-memory host stores a drag as the offset, adds drags together, and refuses a missing size', () => {
    const host = new MemorySketchHost(frame, { entities: PLATE, constraints: [SIZE] });
    expect(host.moveLabel('k', { x: 2, y: 1 })).toMatchObject({ ok: true });
    expect(host.moveLabel('k', { x: 3, y: -5 })).toMatchObject({ ok: true });
    expect(host.snapshot().constraints.find((c) => c.id === 'k')).toMatchObject({ labelOffset: { dx: 5, dy: -4 } });
    expect(host.moveLabel('nope', { x: 1, y: 1 })).toMatchObject({ ok: false });
  });
});
