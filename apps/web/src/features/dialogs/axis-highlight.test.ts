import { describe, expect, it } from 'vitest';
import type { SketchEntity } from '@cad/document';
import { axisLinesOf, axisWorldSegment, lineOrientation } from './axis-highlight';

const sketch: SketchEntity[] = [
  { id: 'p1', kind: 'point', x: 0, y: 0 },
  { id: 'p2', kind: 'point', x: 0, y: 20 },
  { id: 'p3', kind: 'point', x: 10, y: 20 },
  { id: 'p4', kind: 'point', x: 13, y: 24 },
  { id: 'l1', kind: 'line', start: 'p1', end: 'p2' },
  { id: 'l2', kind: 'line', start: 'p2', end: 'p3' },
  { id: 'l3', kind: 'line', start: 'p3', end: 'p4' },
];

describe('revolve axis lines', () => {
  it('describes each line by its number, length and direction', () => {
    const lines = axisLinesOf(sketch);
    expect(lines.map((l) => l.label)).toEqual([
      'Line 1, 20 mm, vertical',
      'Line 2, 10 mm, horizontal',
      'Line 3, 5 mm, at 53.13 deg',
    ]);
  });

  it('keeps the ids and end points the revolve needs', () => {
    const [first] = axisLinesOf(sketch);
    expect(first).toEqual({ id: 'l1', label: 'Line 1, 20 mm, vertical', start: [0, 0], end: [0, 20] });
  });

  it('reads a line and its reverse as the same direction', () => {
    expect(lineOrientation(-10, 0)).toBe('horizontal');
    expect(lineOrientation(0, -4)).toBe('vertical');
    expect(lineOrientation(-3, -3)).toBe('at 45 deg');
  });

  it('places a sketch line on an origin plane in world space', () => {
    const seg = axisWorldSegment({ kind: 'origin', plane: 'XZ' }, [0, 0], [0, 20]);
    // The XZ plane has sketch x along world X and sketch y along world Z.
    expect(seg).toEqual([
      [0, 0, 0],
      [0, 0, 20],
    ]);
  });

  it('returns no segment for a plane this file does not place', () => {
    expect(axisWorldSegment({ kind: 'referencePlane', featureId: 'f1' }, [0, 0], [1, 0])).toBeNull();
  });
});
