// The circular pattern tool (P3-04f): its stages, the centre pick, refusals in plain words, the angle default of 360, one
// commit that closes the tool, and Escape stepping back. The geometry is checked in edit/circular-pattern.test.ts.
import { describe, expect, it } from 'vitest';
import { resolveSketch } from '../geometry/resolve';
import { freeSnap } from '../snap/engine';
import type { SnapResult } from '../snap/types';
import { createIdSource, type SketchBatch, type SketchEntity } from '../model/types';
import { createTool } from './catalog';
import type { PointerSample, SketchTool, ToolContext, ToolResult } from './types';

const P = (id: string, x: number, y: number): SketchEntity => ({ id, kind: 'point', x, y });

function base(): SketchEntity[] {
  return [P('C', 0, 0), P('pa', 0, 25), { id: 'h0', kind: 'circle', center: 'pa', radius: 3 }, P('la', 10, 0), P('lb', 10, 10), { id: 'L', kind: 'line', start: 'la', end: 'lb' }];
}

function make(entities: SketchEntity[] = base()): SketchTool {
  const sketch = resolveSketch(entities);
  const ctx: ToolContext = { ids: createIdSource(1), sketch: () => sketch, constraints: () => [] };
  return createTool('patternCircular', ctx);
}

function sample(hit: string | null): PointerSample {
  const snap: SnapResult = freeSnap({ x: 0, y: 0 });
  return { cursor: { x: 0, y: 0 }, point: snap.point, snap, hitEntity: hit };
}

const press = (t: SketchTool, hit: string | null): ToolResult => t.handle({ type: 'press', sample: sample(hit) });
const enter = (t: SketchTool): ToolResult => t.handle({ type: 'enter' });
const typeText = (t: SketchTool, text: string) => {
  for (const ch of text) {
    if (ch === '\t') t.handle({ type: 'next' });
    else t.handle({ type: 'char', ch });
  }
};
const committed = (r: ToolResult): SketchBatch | null => (r.commit?.kind === 'add' ? r.commit.batch : null);

describe('circular pattern tool', () => {
  it('refuses a line as a pick, and Enter with nothing picked, in plain words', () => {
    const t = make();
    expect(press(t, 'L').error).toBe('A circular pattern copies points and circles. Click a point or a circle.');
    expect(enter(make()).error).toBe('Click the holes or points to pattern first, then press Enter.');
  });

  it('the centre must be a point: a circle or a line is refused, and Escape goes back to the picks', () => {
    const t = make();
    press(t, 'h0');
    enter(t);
    expect(t.stage()).toBe('Centre');
    expect(press(t, 'h0').error).toBe('The centre is a point. Click a point, not a circle or a line.');
    expect(press(t, null).error).toBe('Click the centre point of the pattern.');
    expect(t.handle({ type: 'escape' })).toEqual({});
    expect(t.stage()).toBe('Pick holes or points');
  });

  it('a centre, then a count and an angle left empty (360): one commit that closes the tool, with six holes on a circle', () => {
    const t = make();
    press(t, 'h0');
    enter(t);
    press(t, 'C');
    expect(t.stage()).toBe('Count and angle');
    expect(t.hint()).toContain('the count is fixed after Enter');
    typeText(t, '6');
    const r = enter(t);
    const batch = committed(r);
    expect(batch).not.toBeNull();
    expect(r.cancelled).toBe(true);
    expect(batch!.entities.filter((e) => e.kind === 'point')).toHaveLength(5);
  });

  it('refuses a missing count in words, and a count of one', () => {
    const t = make();
    press(t, 'h0');
    enter(t);
    press(t, 'C');
    expect(enter(t).error).toBe('Type the count first: the original counts, so 6 makes five copies.');
    typeText(t, '1');
    expect(enter(t).error).toBe('A pattern needs at least two copies: raise the count. The count is a whole number.');
  });

  it('a full circle of two is refused, and a part of a circle is taken with its angle', () => {
    const t = make();
    press(t, 'h0');
    enter(t);
    press(t, 'C');
    typeText(t, '2');
    expect(enter(t).error).toBe('A full circle needs at least three copies. For two, give an angle under 360 degrees.');
    typeText(t, '\t90');
    expect(committed(enter(t))).not.toBeNull();
  });

  it('the preview draws the ring and the copies once the count is typed, and nothing before', () => {
    const t = make();
    press(t, 'h0');
    enter(t);
    press(t, 'C');
    expect(t.preview().curves).toEqual([]);
    typeText(t, '4');
    const pv = t.preview();
    expect(pv.points).toHaveLength(3);
    expect(pv.curves.some((c) => c.kind === 'circle' && Math.abs(c.r - 25) < 1e-6)).toBe(true);
    expect(pv.guides.length).toBeGreaterThan(0);
  });

  it('Escape steps back: from the count to the centre, from the centre to the picks, and from the picks it cancels', () => {
    const t = make();
    press(t, 'h0');
    enter(t);
    press(t, 'C');
    typeText(t, '6');
    t.handle({ type: 'escape' });
    expect(t.stage()).toBe('Count and angle');
    expect(t.handle({ type: 'escape' })).toEqual({});
    expect(t.stage()).toBe('Centre');
    expect(t.handle({ type: 'escape' })).toEqual({});
    expect(t.stage()).toBe('Pick holes or points');
    t.handle({ type: 'escape' }); // the picks are cleared
    expect(t.handle({ type: 'escape' }).cancelled).toBe(true);
  });
});
