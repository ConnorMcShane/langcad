import { describe, expect, it } from 'vitest';
import { GROUP_GAP, MORE_WIDTH, shownTools, toolsThatFit, type FitItem } from './part-toolbar-layout';

const items: FitItem[] = [
  { id: 'a1', group: 'sketch' },
  { id: 'a2', group: 'sketch' },
  { id: 'b1', group: 'history' },
  { id: 'c1', group: 'features' },
];

const widths = (w: Record<string, number>) => new Map(Object.entries(w));

describe('toolsThatFit', () => {
  it('shows every tool when they all fit, group gaps included', () => {
    const w = widths({ a1: 30, a2: 30, b1: 30, c1: 30 });
    // Four tools in three groups: two group gaps.
    const total = 120 + 2 * GROUP_GAP;
    expect(toolsThatFit(items, w, total)).toBe(4);
  });

  it('counts the group gaps in the all-fit total: one pixel short and the fit moves to the prefix rule', () => {
    const w = widths({ a1: 30, a2: 30, b1: 30, c1: 30 });
    const total = 120 + 2 * GROUP_GAP;
    // 153 is one short of 154. The prefix rule keeps room for More: 96 + 30 = 126 fits, the second sketch tool (156) does not.
    expect(toolsThatFit(items, w, total - 1)).toBe(1);
  });

  it('keeps room for More: the prefix that fits beside it, not one that fills the bar', () => {
    const w = widths({ a1: 40, a2: 40, b1: 40, c1: 40 });
    // Total 194 needs the prefix rule below it. 96 + 40 + 40 = 176 fits in 190; the history tool needs 176 + 17 + 40 = 233.
    expect(toolsThatFit(items, w, 190)).toBe(2);
    // 170 leaves room for one tool only: 96 + 40 = 136 fits, 176 does not.
    expect(toolsThatFit(items, w, 170)).toBe(1);
  });

  it('charges a group gap before each new group in the prefix rule', () => {
    const w = widths({ a1: 10, a2: 10, b1: 60, c1: 60 });
    // Total 174 (two gaps). At 173 the prefix rule runs: More takes 96, the sketch tools 20, so 116. The history tool then
    // needs a gap of 17 and 60 more: 193, past 173. At 190 the total fits, so all four show.
    expect(toolsThatFit(items, w, 173)).toBe(2);
    expect(toolsThatFit(items, w, 190)).toBe(4);
  });

  it('shows none when not even the first tool fits beside More', () => {
    const w = widths({ a1: 50, a2: 50, b1: 50, c1: 50 });
    expect(toolsThatFit(items, w, MORE_WIDTH + 49)).toBe(0);
  });

  it('counts a tool that is not measured yet as 0 wide', () => {
    // Only the two group gaps are counted: 34 px, which fits in 200.
    expect(toolsThatFit(items, widths({}), 200)).toBe(4);
  });

  it('gives no gap for a single group', () => {
    const one: FitItem[] = [
      { id: 'x', group: 'g' },
      { id: 'y', group: 'g' },
    ];
    expect(toolsThatFit(one, widths({ x: 40, y: 40 }), 80)).toBe(2);
    expect(toolsThatFit(one, widths({ x: 40, y: 40 }), 79)).toBe(0);
  });
});

describe('shownTools', () => {
  const w = widths({ a1: 40, a2: 40, b1: 40, c1: 40 });
  const ids = (available: number, rare: string[]) => shownTools(items, w, available, rare).map((t) => t.id);
  const all = 160 + 2 * GROUP_GAP;

  it('keeps every tool when all fit, the rare ones too', () => {
    expect(ids(all, ['a2'])).toEqual(['a1', 'a2', 'b1', 'c1']);
  });
  it('keeps room for More when it is on the bar in any case', () => {
    const total = 160 + 2 * GROUP_GAP;
    expect(shownTools(items, w, total + MORE_WIDTH, [], GROUP_GAP, true)).toHaveLength(4);
    expect(shownTools(items, w, total + MORE_WIDTH - 1, [], GROUP_GAP, true).length).toBeLessThan(4);
  });

  it('puts the rare tools into More first, and only as many as it takes', () => {
    // Without a2: 120 of tools, two gaps and More.
    const needed = 120 + 2 * GROUP_GAP + MORE_WIDTH;
    expect(shownTools(items, widths({ a1: 40, a2: 140, b1: 40, c1: 40 }), needed, ['a2', 'b1']).map((t) => t.id)).toEqual(['a1', 'b1', 'c1']);
  });
  it('takes tools from the end once the rare ones are gone', () => {
    expect(ids(MORE_WIDTH + 80 + GROUP_GAP, ['a2'])).toEqual(['a1', 'b1']);
    expect(ids(MORE_WIDTH + 10, ['a2'])).toEqual([]);
  });
});
