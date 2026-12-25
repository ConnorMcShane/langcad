// The part toolbar's fit: how many tools, in toolbar order, fit on the bar, and the rest go into the More menu. Pure, so the
// rule is unit tested (part-toolbar-layout.test.ts). The tools show their icons only, so a tool is narrow and most fit.

/** The room kept for the More button when some tools move into it (its icon, its word and its padding). */
export const MORE_WIDTH = 96;
/** The space between two groups on the bar: the padding of each side of a group (8 + 8) and the thin rule (1). A look with other spacing gives its own. */
export const GROUP_GAP = 17;

export interface FitItem {
  readonly id: string;
  readonly group: string;
}

/**
 * How many of `items` (in order) fit in `available` pixels. `widths` holds each tool's measured width; a missing one counts as 0.
 * When every tool fits, the answer is all of them. Otherwise room is kept for More, and the tools are taken in order until the
 * next one would not fit. A new group costs GROUP_GAP before its first tool.
 */
export function toolsThatFit(items: readonly FitItem[], widths: ReadonlyMap<string, number>, available: number, groupGap = GROUP_GAP): number {
  const widthOf = (id: string) => widths.get(id) ?? 0;
  const groupCount = new Set(items.map((t) => t.group)).size;
  const total = items.reduce((sum, t) => sum + widthOf(t.id), 0) + Math.max(0, groupCount - 1) * groupGap;
  if (total <= available) return items.length;
  let used = MORE_WIDTH;
  let shown = 0;
  let prevGroup: string | null = null;
  for (const t of items) {
    const gap = prevGroup !== null && prevGroup !== t.group ? groupGap : 0;
    const w = widthOf(t.id);
    if (used + gap + w > available) break;
    used += gap + w;
    shown++;
    prevGroup = t.group;
  }
  return shown;
}

/**
 * The tools that stay on the bar, in toolbar order. When not all fit, the tools in `rare` go into More first, in that order, so what is
 * used every day stays in reach. Only when that is not enough do tools leave from the end. `always`: More is on the bar in any case.
 */
export function shownTools<T extends FitItem>(items: readonly T[], widths: ReadonlyMap<string, number>, available: number, rare: readonly string[], groupGap = GROUP_GAP, always = false): T[] {
  if (toolsThatFit(items, widths, available - (always ? MORE_WIDTH : 0), groupGap) === items.length) return [...items];
  let left = [...items];
  for (const id of rare) {
    left = left.filter((t) => t.id !== id);
    // More is on the bar now, so its room is taken off first.
    if (toolsThatFit(left, widths, available - MORE_WIDTH, groupGap) === left.length) return left;
  }
  let used = MORE_WIDTH;
  const end = left.findIndex((t, i) => {
    used += (widths.get(t.id) ?? 0) + (i > 0 && left[i - 1]!.group !== t.group ? groupGap : 0);
    return used > available;
  });
  return end < 0 ? left : left.slice(0, end);
}
