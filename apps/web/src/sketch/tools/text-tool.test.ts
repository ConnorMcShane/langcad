import { describe, expect, it } from 'vitest';
import { TextTool } from './text-tool';
import type { PointerSample, ToolContext, ToolResult } from './types';

let n = 0;
const ctx = { ids: { next: (p: string) => `${p}${++n}`, entity: () => `e${++n}`, constraint: () => `c${++n}` }, sketch: () => ({}) } as unknown as ToolContext;
const at = (x: number, y: number): PointerSample => ({ cursor: { x, y }, point: { x, y }, snap: { point: { x, y }, kind: 'none', candidates: [], relations: [] }, hitEntity: null }) as unknown as PointerSample;
const type = (t: TextTool, s: string): void => {
  for (const ch of s) t.handle({ type: 'char', ch });
};
const placed = (r: ToolResult): { value: string; height: number } => {
  const batch = (r.commit as unknown as { batch: { entities: { kind: string; value: string; height: number }[] } }).batch;
  return batch.entities.find((e) => e.kind === 'text')!;
};

describe('the Text tool', () => {
  it('letters are 10 mm high until another height is typed', () => {
    const t = new TextTool(ctx);
    t.handle({ type: 'press', sample: at(0, 0) });
    type(t, 'Hi 8');
    expect(placed(t.handle({ type: 'enter' }))).toMatchObject({ value: 'Hi 8', height: 10 });
  });

  it('a number typed before the click is the height, and the next text keeps it', () => {
    const t = new TextTool(ctx);
    type(t, '4.5');
    expect(t.hud()?.fields).toMatchObject([{ label: 'Height', text: '4.5', active: true }]);
    t.handle({ type: 'press', sample: at(0, 0) });
    type(t, '42');
    expect(t.hud()?.fields).toMatchObject([{ label: 'Text', text: '42', active: true }, { label: 'Height', text: '4.5', active: false }]);
    expect(placed(t.handle({ type: 'enter' }))).toMatchObject({ value: '42', height: 4.5 });
    t.handle({ type: 'press', sample: at(0, 9) });
    type(t, 'B');
    expect(placed(t.handle({ type: 'enter' }))).toMatchObject({ value: 'B', height: 4.5 });
  });

  it('Tab goes to the height and back while the text is typed', () => {
    const t = new TextTool(ctx);
    t.handle({ type: 'press', sample: at(0, 0) });
    type(t, 'VOL');
    t.handle({ type: 'next' });
    expect(t.acceptsChar('x')).toBe(false);
    type(t, '6');
    t.handle({ type: 'next' });
    type(t, '1');
    const ys = t.preview().curves.flatMap((c) => (c.kind === 'line' ? [c.a.y, c.b.y] : []));
    expect(Math.max(...ys)).toBeGreaterThan(5.9);
    expect(Math.max(...ys)).toBeLessThan(6.4);
    expect(placed(t.handle({ type: 'enter' }))).toMatchObject({ value: 'VOL1', height: 6 });
  });

  it('a height of nothing is refused', () => {
    const t = new TextTool(ctx);
    type(t, '0');
    expect(t.handle({ type: 'press', sample: at(0, 0) }).error).toMatch(/more than 0/);
  });
});
