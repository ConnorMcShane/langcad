// Dragging: driving pins on a 100-line chain, continuity, no mirrored flip on the two-circle triangle,
// line, radius and arc drags, and refusal on an inconsistent sketch.

import { describe, expect, test } from 'vitest';
import { beginDrag } from '../src/drag';
import { loadPlanegcs } from '../src/planegcs';
import type { DragFrame, Point2, SketchInput } from '../src/types';
import { arc, chain, circle, con, line, pt, rectangle, sketch } from './fixtures';

const modP = loadPlanegcs();
const P = (entity: string, point: 'self' | 'start' | 'end' | 'center' = 'self') => ({ entity, point });

function dist(a: Point2, b: Point2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

describe('dragging a point on a chain', () => {
  test('100-line under-constrained chain: driving pins, the point follows the pointer, motion stays bounded', async () => {
    const mod = await modP;
    const s = chain(100, false, 1);
    // Drag targets are the solved start plus (pointer - grab), so grab is the solved position of p50.
    const g = (await import('../src/solve')).solveSketch(mod, s).points.p50!;
    const b = beginDrag(mod, s, { kind: 'point', point: 'p50' }, g);
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    expect(b.pinMode).toBe('driving');
    const frames: DragFrame[] = [];
    const pointers: Point2[] = [];
    // Pointer path within reach of the chain: 20 steps of (0.4, 0.2) mm.
    for (let i = 1; i <= 20; i++) {
      const p = { x: g.x + 0.4 * i, y: g.y + 0.2 * i };
      pointers.push(p);
      frames.push(b.session.move(p));
    }
    const end = b.session.end();
    frames.forEach((f, i) => {
      expect(f.status).toBe('ok');
      expect(f.pinMode).toBe('driving');
      expect(dist(f.points.p50!, pointers[i]!)).toBeLessThan(1e-6);
      expect(f.maxDisplacement).toBeLessThan(10 * Math.hypot(0.4, 0.2) + 1e-6);
    });
    expect(end.status).toBe('ok');
  });

  test('a single driving move on the 100-line chain reports its frame time', async () => {
    const mod = await modP;
    const s = chain(100, false, 1);
    const g = (await import('../src/solve')).solveSketch(mod, s).points.p50!;
    const b = beginDrag(mod, s, { kind: 'point', point: 'p50' }, g);
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    const frame = b.session.move({ x: g.x + 0.3, y: g.y + 0.1 });
    expect(frame.ms).toBeGreaterThan(0);
    expect(frame.steps).toBeGreaterThanOrEqual(1);
    b.session.end();
  });
});

describe('no mirrored flip', () => {
  // A at (0,0) and B at (10,0) fixed; C at distance 8 from A and 6 from B. Two solutions, mirrored in x-axis:
  // (6.4, +4.8) and (6.4, -4.8). A drag must not jump between them.
  const triangle = (): SketchInput =>
    sketch(
      [pt('A', 0, 0), pt('B', 10, 0), pt('C', 6.4, 4.8)],
      [
        con({ kind: 'fixed', point: P('A') }, 'fA'),
        con({ kind: 'fixed', point: P('B') }, 'fB'),
        con({ kind: 'distance', a: P('C'), b: P('A'), value: 8 }, 'dA'),
        con({ kind: 'distance', a: P('C'), b: P('B'), value: 6 }, 'dB'),
      ],
    );

  test('dragging C down through the x-axis never mirrors to the other solution', async () => {
    const mod = await modP;
    const b = beginDrag(mod, triangle(), { kind: 'point', point: 'C' }, { x: 6.4, y: 4.8 });
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    let prev: Point2 = { x: 6.4, y: 4.8 };
    for (let i = 1; i <= 50; i++) {
      const frame = b.session.move({ x: 6.4, y: 4.8 - 0.2 * i });
      const c = frame.points.C!;
      expect(c.y).toBeGreaterThan(0); // stayed on the upper branch
      expect(dist(c, prev)).toBeLessThan(10 * 0.2 + 1e-6);
      expect(Math.hypot(c.x, c.y)).toBeCloseTo(8, 5); // still at distance 8 from A
      expect(Math.hypot(c.x - 10, c.y)).toBeCloseTo(6, 5); // still at distance 6 from B
      prev = c;
    }
    b.session.end();
  });

  test('a small drag of C keeps C on the same branch and tracks it', async () => {
    const mod = await modP;
    const b = beginDrag(mod, triangle(), { kind: 'point', point: 'C' }, { x: 6.4, y: 4.8 });
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    const f = b.session.move({ x: 6.45, y: 4.8 });
    expect(f.points.C!.y).toBeGreaterThan(4);
    expect(Math.abs(f.points.C!.x - 6.4)).toBeLessThan(0.1);
    b.session.end();
  });
});

describe('dragging lines, circles and arcs', () => {
  test('a free line moves as a whole with its pointer delta (driving pins on both ends)', async () => {
    const mod = await modP;
    const s = sketch([pt('A', 0, 0), pt('B', 10, 0), line('L', 'A', 'B')], []);
    const b = beginDrag(mod, s, { kind: 'line', line: 'L' }, { x: 5, y: 0 });
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    const f = b.session.move({ x: 7, y: 1 });
    expect(f.points.A!.x).toBeCloseTo(2, 6);
    expect(f.points.A!.y).toBeCloseTo(1, 6);
    expect(f.points.B!.x).toBeCloseTo(12, 6);
    expect(f.points.B!.y).toBeCloseTo(1, 6);
    b.session.end();
  });

  test('a free circle radius follows the pointer distance from the centre', async () => {
    const mod = await modP;
    const s = sketch([pt('C', 0, 0), circle('K', 'C', 3)], []);
    const b = beginDrag(mod, s, { kind: 'circleRadius', circle: 'K' }, { x: 3, y: 0 });
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    const f = b.session.move({ x: 6, y: 0 });
    expect(f.radii.K!).toBeCloseTo(6, 6);
    b.session.end();
  });

  test('an arc moves as a whole, with its centre and end points following the pointer delta', async () => {
    const mod = await modP;
    const s = sketch(
      [pt('C', 0, 0), pt('S', 5, 0), pt('E', 0, 5), arc('A', 'C', 'S', 'E')],
      [],
    );
    const b = beginDrag(mod, s, { kind: 'arc', arc: 'A' }, { x: 0, y: 0 });
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    const f = b.session.move({ x: 2, y: -1 });
    expect(f.points.C!.x).toBeCloseTo(2, 5);
    expect(f.points.C!.y).toBeCloseTo(-1, 5);
    expect(f.points.S!.x).toBeCloseTo(7, 5);
    expect(f.points.E!.y).toBeCloseTo(4, 5);
    expect(f.radii.A!).toBeCloseTo(5, 5);
    b.session.end();
  });

  test('a fully constrained rectangle corner cannot move: the drag holds the geometry and reports it', async () => {
    const mod = await modP;
    const s = rectangle(40, 25);
    // Solved corner of the 40 x 25 rectangle with P0 at (0.3, -0.2).
    const corner = { x: 40.3, y: 24.8 };
    const b = beginDrag(mod, s, { kind: 'point', point: 'P2' }, corner);
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    const before = { ...b.session.move(corner).points };
    const after = b.session.move({ x: 60, y: 40 });
    expect(after.points.P2!.x).toBeCloseTo(before.P2!.x, 6);
    expect(after.points.P2!.y).toBeCloseTo(before.P2!.y, 6);
    b.session.end();
  });
});

describe('refusal', () => {
  test('a drag on a sketch with conflicting constraints is refused with diagnostics', async () => {
    const mod = await modP;
    const base = rectangle(40, 25);
    const bad: SketchInput = { entities: base.entities, constraints: [...base.constraints, con({ kind: 'horizontalDistance', a: P('P0'), b: P('P1'), value: 50 }, 'wbad')] };
    const b = beginDrag(mod, bad, { kind: 'point', point: 'P2' }, { x: 42, y: 28 });
    expect(b.ok).toBe(false);
    if (b.ok) return;
    expect(b.diagnostics.some((d) => d.severity === 'error')).toBe(true);
  });
});
