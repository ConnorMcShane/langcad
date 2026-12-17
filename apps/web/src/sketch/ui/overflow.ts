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

/**
 * The groups that move into More, when the row cannot show them all. Groups in `leaveFirst` leave first, in that order, and
 * the others (here Dimension and Constraints) stay on the row as long as anything else can go. Only the fewest groups are
 * moved. The row keeps `moreWidth` for the More button whenever a group is moved. Pure, so the rule is unit tested.
 */
export function hiddenByFit(
  order: readonly string[],
  widths: ReadonlyMap<string, number>,
  leaveFirst: readonly string[],
  available: number,
  moreWidth: number,
): Set<string> {
  const shownWidth = (hidden: ReadonlySet<string>): number =>
    order.reduce((sum, id) => (hidden.has(id) ? sum : sum + (widths.get(id) ?? 0)), 0);
  const hidden = new Set<string>();
  if (shownWidth(hidden) <= available) return hidden;
  for (const id of leaveFirst) {
    hidden.add(id);
    if (shownWidth(hidden) + moreWidth <= available) return hidden;
  }
  // Nothing else can go: the row keeps the groups it cannot move and the caller shows them as far as they fit.
  return hidden;
}
