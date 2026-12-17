// The part toolbar's fit: how many tools, in toolbar order, fit on the bar, and the rest go into the More menu. Pure, so the
// rule is unit tested (part-toolbar-layout.test.ts). The tools show their icons only, so a tool is narrow and most fit.

/** The room kept for the More button when some tools move into it (its icon, its word and its padding). */
export const MORE_WIDTH = 96;
/** The space between two groups on the bar: the padding of each side of a group (8 + 8) and the thin rule (1). */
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
export function toolsThatFit(items: readonly FitItem[], widths: ReadonlyMap<string, number>, available: number): number {
  const widthOf = (id: string) => widths.get(id) ?? 0;
  const groupCount = new Set(items.map((t) => t.group)).size;
  const total = items.reduce((sum, t) => sum + widthOf(t.id), 0) + Math.max(0, groupCount - 1) * GROUP_GAP;
  if (total <= available) return items.length;
  let used = MORE_WIDTH;
  let shown = 0;
  let prevGroup: string | null = null;
  for (const t of items) {
    const gap = prevGroup !== null && prevGroup !== t.group ? GROUP_GAP : 0;
    const w = widthOf(t.id);
    if (used + gap + w > available) break;
    used += gap + w;
    shown++;
    prevGroup = t.group;
  }
  return shown;
}
