import { describe, expect, it } from 'vitest';
import { resolveSketch } from '../geometry/resolve';
import { createIdSource, type SketchEdit, type SketchEntity } from '../model/types';
import { planLineOffset } from './offset';

const P = (id: string, x: number, y: number): SketchEntity => ({ id, kind: 'point', x, y });
const L = (id: string, start: string, end: string): SketchEntity => ({ id, kind: 'line', start, end });

/** A 40 mm line along x from (0,0) to (40,0). */
function baseline(): SketchEntity[] {
  return [P('p1', 0, 0), P('p2', 40, 0), L('b', 'p1', 'p2')];
}

function expectEdit(o: ReturnType<typeof planLineOffset>): SketchEdit {
  if ('error' in o) throw new Error(`expected an edit, got: ${o.error}`);
  return o;
}

function pointOf(edit: SketchEdit, id: string) {
  return edit.addEntities.find((e) => e.id === id) as { x: number; y: number };
}

describe('offset of one line', () => {
  it('puts the copy on the side the pointer is on, at the typed distance', () => {
    const sketch = resolveSketch(baseline());
    const above = expectEdit(planLineOffset(sketch, 'b', { x: 20, y: 9 }, '5 mm', 5, createIdSource(50)));
    const lineAbove = above.addEntities.find((e) => e.kind === 'line')!;
    const starts = [pointOf(above, (lineAbove as { start: string }).start), pointOf(above, (lineAbove as { end: string }).end)];
    expect(starts.map((p) => [p.x, p.y])).toEqual([[0, 5], [40, 5]]);

    const below = expectEdit(planLineOffset(sketch, 'b', { x: 20, y: -9 }, '5 mm', 5, createIdSource(50)));
    const lineBelow = below.addEntities.find((e) => e.kind === 'line')!;
    const p1 = pointOf(below, (lineBelow as { start: string }).start);
    expect([p1.x, p1.y]).toEqual([0, -5]);
  });

  it('links the copy with one parallel and one distance between the lines, and the distance keeps the typed expression', () => {
    const edit = expectEdit(planLineOffset(resolveSketch(baseline()), 'b', { x: 20, y: 9 }, '2 * 3 mm', 6, createIdSource(50)));
    const kinds = edit.addConstraints.map((c) => c.constraint.kind);
    expect(kinds).toEqual(['parallel', 'distanceBetweenLines']);
    const dist = edit.addConstraints.find((c) => c.constraint.kind === 'distanceBetweenLines')!.constraint;
    expect(dist).toMatchObject({ a: 'b', value: { expr: '2 * 3 mm' } });
  });

  it('refuses a line with no length, and a distance that is not more than zero', () => {
    const zero = resolveSketch([P('p1', 3, 3), P('p2', 3, 3), L('z', 'p1', 'p2')]);
    expect(planLineOffset(zero, 'z', { x: 0, y: 0 }, '5 mm', 5, createIdSource(50))).toEqual({ error: 'This line has no length, so it has no side to offset to.' });
    expect('error' in planLineOffset(resolveSketch(baseline()), 'b', { x: 0, y: 1 }, '0 mm', 0, createIdSource(50))).toBe(true);
  });

  it('refuses a pick that is not a line', () => {
    expect('error' in planLineOffset(resolveSketch(baseline()), 'p1', { x: 0, y: 1 }, '5 mm', 5, createIdSource(50))).toBe(true);
  });
});
