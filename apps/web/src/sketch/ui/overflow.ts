/**
 * How many toolbar groups fit in a row. Groups are taken in order. When not all
 * fit, room is kept for the "More" button, and the groups after the last one
 * that fits move into the menu. Pure, so the rule is unit tested.
 */
export function fitCount(widths: readonly number[], available: number, moreWidth: number): number {
  const total = widths.reduce((sum, w) => sum + w, 0);
  if (total <= available) return widths.length;
  let used = 0;
  for (let i = 0; i < widths.length; i++) {
    if (used + widths[i]! + moreWidth > available) return i;
    used += widths[i]!;
  }
  return widths.length;
}
