// The linear pattern tool (P3-04f): its stages, its refusals in plain words, H and V at the direction stage, the preview,
// Enter as one commit that closes the tool, and Escape stepping back. The geometry itself is checked in edit/pattern.test.ts.
import { describe, expect, it } from 'vitest';
import { resolveSketch } from '../geometry/resolve';
import { freeSnap } from '../snap/engine';
import type { SnapResult } from '../snap/types';
import { createIdSource, type SketchBatch, type SketchEntity } from '../model/types';
import { createTool } from '../tools/catalog';
import type { PointerSample, SketchTool, ToolContext, ToolResult } from '../tools/types';

const P = (id: string, x: number, y: number): SketchEntity => ({ id, kind: 'point', x, y });

/** A circle of radius 4 at the origin (centre pa), and a horizontal line L from (0,-20) to (0,20), for a direction. */
function base(): SketchEntity[] {
  return [
    P('pa', 0, 0),
    { id: 'h0', kind: 'circle', center: 'pa', radius: 4 },
    P('la', 0, -20),
    P('lb', 0, 20),
    { id: 'L', kind: 'line', start: 'la', end: 'lb' },
  ];
}

function make(entities: SketchEntity[] = base()): SketchTool {
  const sketch = resolveSketch(entities);
  const ctx: ToolContext = { ids: createIdSource(1), sketch: () => sketch };
  return createTool('patternLinear', ctx);
}

function sample(x: number, y: number, hit: string | null = null): PointerSample {
  const snap: SnapResult = freeSnap({ x, y });
  return { cursor: { x, y }, point: snap.point, snap, hitEntity: hit };
}

const press = (t: SketchTool, hit: string | null, x = 0, y = 0): ToolResult => t.handle({ type: 'press', sample: sample(x, y, hit) });
const enter = (t: SketchTool): ToolResult => t.handle({ type: 'enter' });
const typeText = (t: SketchTool, text: string): void => {
  for (const ch of text) {
    if (ch === '\t') t.handle({ type: 'next' });
    else t.handle({ type: 'char', ch });
  }
};

function committed(r: ToolResult): SketchBatch | null {
  return r.commit?.kind === 'add' ? r.commit.batch : null;
}

describe('linear pattern tool: picks', () => {
  it('refuses a click on a line, in plain words, and does not pick it', () => {
    const t = make();
    expect(press(t, 'L').error).toBe('A linear pattern copies points and circles. Click a point or a circle.');
  });

  it('refuses Enter with nothing picked, and a click on empty sketch', () => {
    const t = make();
    expect(enter(t).error).toBe('Click the holes or points to pattern first, then press Enter.');
    expect(press(t, null).error).toBe('Click the holes or points to pattern. Press Enter when all are picked.');
  });

  it('each click on a circle toggles it, and the hint counts the picks', () => {
    const t = make();
    press(t, 'h0');
    expect(t.hint()).toContain('1 picked');
    press(t, 'h0');
    expect(t.hint()).toContain('Click the holes');
  });
});

describe('linear pattern tool: stages and keys', () => {
  it('the direction stage takes H and V as keys and a line as a click; the other letters are not typed into it', () => {
    const t = make();
    press(t, 'h0');
    enter(t);
    expect(t.stage()).toBe('Direction');
    expect(t.acceptsChar?.('h')).toBe(true);
    expect(t.acceptsChar?.('V')).toBe(true);
    expect(t.acceptsChar?.('x')).toBe(false);
    expect(t.handle({ type: 'char', ch: 'v' }).error).toBeNull();
    expect(t.stage()).toBe('Count and spacing');
  });

  it('a click on a line sets the direction', () => {
    const t = make();
    press(t, 'h0');
    enter(t);
    press(t, 'L');
    expect(t.stage()).toBe('Count and spacing');
  });

  it('refuses a click on empty space in the direction stage, and Enter there, in plain words', () => {
    const t = make();
    press(t, 'h0');
    enter(t);
    expect(press(t, null).error).toBe('Click a line for the direction, or press H for horizontal or V for vertical.');
    expect(enter(t).error).toBe('Press H for horizontal, V for vertical, or click a line for the direction.');
  });

  it('the hint says the count is fixed after Enter, in the size stage', () => {
    const t = make();
    press(t, 'h0');
    enter(t);
    press(t, null);
    t.handle({ type: 'char', ch: 'h' });
    expect(t.hint()).toContain('the count is fixed after Enter');
  });
});

describe('linear pattern tool: the commit', () => {
  it('a row of five holes made from typed values is one commit and closes the tool', () => {
    const t = make();
    press(t, 'h0');
    enter(t);
    t.handle({ type: 'char', ch: 'h' });
    typeText(t, '5\t10');
    const r = enter(t);
    const batch = committed(r);
    expect(batch).not.toBeNull();
    expect(r.cancelled).toBe(true);
    expect(batch!.entities.filter((e) => e.kind === 'circle')).toHaveLength(4);
  });

  it('a second direction is taken from the count 2 and spacing 2 fields', () => {
    const t = make();
    press(t, 'h0');
    enter(t);
    t.handle({ type: 'char', ch: 'v' });
    typeText(t, '3\t10\t2\t15');
    const batch = committed(enter(t));
    expect(batch).not.toBeNull();
    // 3 by 2 grid: the original plus 5 copies, each with a circle.
    expect(batch!.entities.filter((e) => e.kind === 'circle')).toHaveLength(5);
  });

  it('refuses a count of one, a missing spacing, and a missing count, each in plain words', () => {
    const t = make();
    press(t, 'h0');
    enter(t);
    t.handle({ type: 'char', ch: 'h' });
    expect(enter(t).error).toBe('Type the count first: the original counts, so 5 makes four copies.');
    typeText(t, '1');
    expect(enter(t).error).toBe('Type the spacing in mm, then press Enter.');
    typeText(t, '\t10');
    expect(enter(t).error).toBe('A pattern needs at least two copies: raise a count.');
  });

  it('refuses a count that is not a whole number, in plain words', () => {
    const t = make();
    press(t, 'h0');
    enter(t);
    t.handle({ type: 'char', ch: 'h' });
    typeText(t, '2.5\t10');
    expect(enter(t).error).toBe('The count must be a whole number of 1 or more.');
  });
});

describe('linear pattern tool: Escape steps back', () => {
  it('from the fields to the direction, from the direction to the picks, and from the picks it cancels', () => {
    const t = make();
    press(t, 'h0');
    enter(t);
    t.handle({ type: 'char', ch: 'h' });
    expect(t.stage()).toBe('Count and spacing');
    // Typed text is cleared first, then the stage steps back.
    typeText(t, '5');
    expect(t.handle({ type: 'escape' })).toEqual({});
    expect(t.stage()).toBe('Count and spacing');
    expect(t.handle({ type: 'escape' })).toEqual({});
    expect(t.stage()).toBe('Direction');
    expect(t.handle({ type: 'escape' })).toEqual({});
    // The picks are kept at the first step back; the next Escape clears them, and the one after cancels the tool.
    expect(t.stage()).toBe('Pick holes or points');
    expect(t.handle({ type: 'escape' })).toEqual({});
    expect(t.handle({ type: 'escape' }).cancelled).toBe(true);
  });
});

describe('linear pattern tool: preview', () => {
  it('draws the copies as circles and their helper lines while the values are typed', () => {
    const t = make();
    press(t, 'h0');
    enter(t);
    t.handle({ type: 'char', ch: 'h' });
    expect(t.preview().curves).toEqual([]);
    typeText(t, '3\t10');
    const pv = t.preview();
    expect(pv.curves.filter((c) => c.kind === 'circle')).toHaveLength(2);
    expect(pv.points).toHaveLength(2);
    expect(pv.guides.length).toBeGreaterThan(0);
  });

  it('shows nothing for values that do not read, rather than an error', () => {
    const t = make();
    press(t, 'h0');
    enter(t);
    t.handle({ type: 'char', ch: 'h' });
    typeText(t, '1\t10');
    expect(t.preview().curves).toEqual([]);
  });
});

describe('linear pattern tool: an empty sketch', () => {
  it('a pick on an empty sketch refuses in plain words and nothing is committed', () => {
    const t = make([]);
    const r = press(t, 'nothing');
    expect(r.error).toBe('A linear pattern copies points and circles. Click a point or a circle.');
    expect(committed(r)).toBeNull();
  });
});
