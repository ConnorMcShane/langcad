/**
 * Where a constraint symbol goes, in screen pixels. Pure: the annotation layer measures and applies the result.
 *
 * Rules: a symbol sits beside its geometry, never on the anchor point. It takes the first offset that covers
 * no dimension label and no earlier symbol. When no full-size place is clear it becomes a dot. When even a dot
 * has no place it is hidden. A lit symbol (its geometry is hovered or selected) is always full size.
 */

export interface PixelRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface SymbolSize {
  readonly w: number;
  readonly h: number;
}

export type SymbolPlacement =
  | { readonly kind: 'chip'; readonly rect: PixelRect }
  | { readonly kind: 'dot'; readonly rect: PixelRect }
  | { readonly kind: 'hidden' };

/** A dot is what a crowded symbol becomes. */
export const DOT_SIZE: SymbolSize = { w: 6, h: 6 };

/** Offsets tried in order from the anchor, in pixels. The first clear one is used. None is zero. */
export const SYMBOL_OFFSETS: readonly (readonly [number, number])[] = [
  [14, -14],
  [-14, -14],
  [14, 14],
  [-14, 14],
  [0, -16],
  [0, 16],
  [16, 0],
  [-16, 0],
  [0, -32],
  [0, 32],
  [32, 0],
  [-32, 0],
];

export function overlaps(a: PixelRect, b: PixelRect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function firstClear(anchor: { x: number; y: number }, size: SymbolSize, taken: readonly PixelRect[]): PixelRect | null {
  for (const [dx, dy] of SYMBOL_OFFSETS) {
    const rect = { x: anchor.x + dx - size.w / 2, y: anchor.y + dy - size.h / 2, w: size.w, h: size.h };
    if (!taken.some((t) => overlaps(rect, t))) return rect;
  }
  return null;
}

/** Places one symbol at pixel anchor `at`, given the rectangles already taken. */
export function placeSymbol(
  at: { x: number; y: number },
  full: SymbolSize,
  taken: readonly PixelRect[],
  lit: boolean,
): SymbolPlacement {
  const chip = firstClear(at, full, taken);
  if (chip) return { kind: 'chip', rect: chip };
  if (lit) {
    // Lit with no clear place: keep the first offset, so it stays beside its geometry.
    const [dx, dy] = SYMBOL_OFFSETS[0]!;
    return { kind: 'chip', rect: { x: at.x + dx - full.w / 2, y: at.y + dy - full.h / 2, w: full.w, h: full.h } };
  }
  const dot = firstClear(at, DOT_SIZE, taken);
  return dot ? { kind: 'dot', rect: dot } : { kind: 'hidden' };
}
