// The rounded rectangle tool (P3-12): what a commit holds, typed and pointer radii, the refusals in words, Escape,
// and the catalogue entries that find it. The real solver is checked in modelling/rounded-rectangle.real.test.ts.

import { describe, expect, it } from 'vitest';
import { resolveSketch } from '../geometry/resolve';
import { freeSnap } from '../snap/engine';
import type { SnapResult } from '../snap/types';
import { createIdSource, type SketchBatch, type SketchConstraint, type SketchEntity } from '../model/types';
import { createTool, methodsOf, toolForKey, toolInfo } from '../tools/catalog';
import { pointerRadius, roundedOutline } from '../tools/rounded-rectangles';
import type { PointerSample, SketchTool, ToolContext, ToolResult } from '../tools/types';

function ctx(): ToolContext {
  const sketch = resolveSketch([]);
  return { ids: createIdSource(1), sketch: () => sketch };
}

function sample(x: number, y: number, snap: SnapResult = freeSnap({ x, y })): PointerSample {
  return { cursor: { x, y }, point: snap.point, snap, hitEntity: null };
}

function move(t: SketchTool, x: number, y: number): void {
  t.handle({ type: 'move', sample: sample(x, y) });
}

function press(t: SketchTool, x: number, y: number): ToolResult {
  return t.handle({ type: 'press', sample: sample(x, y) });
}

function type(t: SketchTool, text: string): void {
  for (const ch of text) {
    if (ch === '\t') t.handle({ type: 'next' });
    else t.handle({ type: 'char', ch });
  }
}

function batchIn(results: ToolResult[]): SketchBatch {
  const hit = results.find((r) => r.commit?.kind === 'add');
  if (!hit || hit.commit?.kind !== 'add') throw new Error('no batch committed');
  return hit.commit.batch;
}

/** Counts constraints by kind. */
function kinds(cs: readonly SketchConstraint[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of cs) out[c.constraint.kind] = (out[c.constraint.kind] ?? 0) + 1;
  return out;
}

/** The radius constraint's value text of the batch, for example '5 mm'. */
function radiusText(b: SketchBatch): string | undefined {
  const c = b.constraints.find((k) => k.constraint.kind === 'radius');
  return c && c.constraint.kind === 'radius' ? c.constraint.value.expr : undefined;
}

function make(): SketchTool {
  return createTool('rectangleRounded', ctx());
}

describe('rounded rectangle: the geometry it commits', () => {
  it('two corners and a radius by pointer: four lines, four arcs, and the relations that make it one rounded rectangle', () => {
    const t = make();
    press(t, 0, 0);
    press(t, 40, 20);
    move(t, 0, 0);
    // The nearest corner is (0,0); the pointer is 2 mm along each axis, so the radius is 2.
    const b = batchIn([press(t, 2, 2)]);
    expect(b.entities.filter((e) => e.kind === 'line')).toHaveLength(4);
    expect(b.entities.filter((e) => e.kind === 'arc')).toHaveLength(4);
    // The joints are shared points, so there are no coincident relations to make: each side meets its corner exactly.
    expect(kinds(b.constraints)).toEqual({
      tangent: 8,
      horizontal: 2,
      vertical: 2,
      radius: 1,
      equal: 3,
    });
    expect(radiusText(b)).toBe('2 mm');
    expect(b.deferred).toEqual([]);
  });

  it('every corner is tangent to the two sides it joins, and the four radii are one size through equal relations', () => {
    const b = batchIn([(() => {
      const t = make();
      press(t, 0, 0);
      press(t, 40, 20);
      return press(t, 5, 5);
    })()]);
    const arcs = b.constraints.filter((c) => c.constraint.kind === 'tangent');
    // Each tangent pairs a side's line with an arc; every arc is tangent to exactly two lines.
    const perArc = new Map<string, number>();
    for (const c of arcs) {
      if (c.constraint.kind !== 'tangent') continue;
      perArc.set(c.constraint.b, (perArc.get(c.constraint.b) ?? 0) + 1);
    }
    expect([...perArc.values()]).toEqual([2, 2, 2, 2]);
    const equalPairs = b.constraints.filter((c) => c.constraint.kind === 'equal');
    expect(equalPairs).toHaveLength(3);
    const radiusArc = b.constraints.find((c) => c.constraint.kind === 'radius');
    expect(radiusArc?.constraint.kind === 'radius' && radiusArc.constraint.entity).toBeTruthy();
  });

  it('typed width, height and radius are the sizes: the sides are measured between the sides, and the radius is one size', () => {
    const t = make();
    move(t, 0, 0);
    // The first corner by typed X and Y, then the opposite corner by typed Width and Height, then the radius.
    type(t, '0\t0');
    t.handle({ type: 'enter' });
    move(t, 40, 20);
    type(t, '40\t20');
    expect(t.handle({ type: 'enter' }).commit).toBeUndefined();
    expect(t.stage()).toBe('Radius');
    type(t, '4');
    const b = batchIn([t.handle({ type: 'enter' })]);
    expect(kinds(b.constraints).horizontalDistance).toBe(1);
    expect(kinds(b.constraints).verticalDistance).toBe(1);
    expect(b.constraints.find((c) => c.constraint.kind === 'horizontalDistance')?.constraint).toMatchObject({ value: { expr: '40 mm' } });
    expect(b.constraints.find((c) => c.constraint.kind === 'verticalDistance')?.constraint).toMatchObject({ value: { expr: '20 mm' } });
    expect(radiusText(b)).toBe('4 mm');
  });

  it('the outline joins its sides and corners end to start, all arcs counter-clockwise from start to end', () => {
    const o = roundedOutline({ x: 0, y: 0 }, { x: 40, y: 20 }, 4);
    // Corner i starts where side i ends, and ends where side i+1 starts.
    for (let i = 0; i < 4; i++) {
      const side = o.sides[i]!;
      const next = o.sides[(i + 1) % 4]!;
      const corner = o.corners[i]!;
      expect(side.e).toEqual(corner.start);
      expect(corner.end).toEqual(next.s);
      expect(Math.hypot(corner.start.x - corner.centre.x, corner.start.y - corner.centre.y)).toBeCloseTo(4, 9);
      expect(Math.hypot(corner.end.x - corner.centre.x, corner.end.y - corner.centre.y)).toBeCloseTo(4, 9);
    }
  });
});

describe('rounded rectangle: refusals in words', () => {
  it('a typed radius that is too large is refused in words, nothing is added, and the radius stage stays open', () => {
    const t = make();
    press(t, 0, 0);
    press(t, 40, 20);
    type(t, '11');
    const refused = t.handle({ type: 'enter' });
    expect(refused.commit).toBeUndefined();
    expect(refused.error).toBe('The radius is too large for this rectangle. It can be at most 10.00 mm, half the shorter side.');
    expect(t.stage()).toBe('Radius');
  });

  it('a pointer radius that is too large is refused in words on the click, and the preview shows the plain box', () => {
    const t = make();
    press(t, 0, 0);
    press(t, 40, 20);
    // The pointer at the centre of the box: the mean offset from the nearest corner is well above half the shorter side.
    move(t, 20, 10);
    const r = press(t, 20, 10);
    expect(r.commit).toBeUndefined();
    expect(r.error).toContain('too large');
    expect(t.preview().curves).toHaveLength(4);
  });

  it('a radius of zero is refused in words', () => {
    const t = make();
    press(t, 0, 0);
    press(t, 40, 20);
    type(t, '0');
    const r = t.handle({ type: 'enter' });
    expect(r.commit).toBeUndefined();
    expect(r.error).toContain('above zero');
  });

  it('a flat box is refused at the opposite corner, in words', () => {
    const t = make();
    press(t, 0, 0);
    const r = press(t, 30, 0);
    expect(r.error).toBe('A rounded rectangle needs a width and a height. Move the pointer further away.');
    expect(t.stage()).toBe('Opposite corner');
  });
});

describe('rounded rectangle: keys and steps', () => {
  it('Escape steps back one stage at a time, and cancels from the first', () => {
    const t = make();
    press(t, 0, 0);
    press(t, 40, 20);
    expect(t.stage()).toBe('Radius');
    expect(t.handle({ type: 'escape' }).cancelled).toBeUndefined();
    expect(t.stage()).toBe('Opposite corner');
    expect(t.handle({ type: 'escape' }).cancelled).toBeUndefined();
    expect(t.stage()).toBe('First corner');
    expect(t.handle({ type: 'escape' }).cancelled).toBe(true);
  });

  it('the preview at the radius stage is the rounded outline with its size labels', () => {
    const t = make();
    press(t, 0, 0);
    press(t, 40, 20);
    move(t, 3, 3);
    type(t, '5');
    const p = t.preview();
    expect(p.curves).toHaveLength(8);
    expect(p.labels.map((l) => l.text)).toEqual(['40.00 mm', '20.00 mm', 'R 5.00 mm']);
  });

  it('the tool is in the Rectangle group, with a shortcut, a method name and search keywords', () => {
    const info = toolInfo('rectangleRounded');
    expect(info.group).toBe('rectangle');
    expect(info.method).toBe('rounded');
    expect(info.shortcut).toBe('Shift+B');
    expect(toolForKey('b', true)).toBe('rectangleRounded');
    expect(methodsOf('rectangle').map((m) => m.kind)).toEqual(['rectangleCorner', 'rectangleCentre', 'rectangleRounded']);
    for (const word of ['rounded', 'fillet', 'corner radius', 'round corners']) {
      expect(info.keywords).toContain(word);
    }
  });

  it('a pointer radius follows the pointer from the nearest corner: the mean of its offsets along x and y', () => {
    expect(pointerRadius({ x: 0, y: 0 }, { x: 40, y: 20 }, { x: 3, y: 1 })).toBe(2);
    expect(pointerRadius({ x: 0, y: 0 }, { x: 40, y: 20 }, { x: 38, y: 19 })).toBe(1.5);
  });
});
