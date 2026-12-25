// Places on a sheet: which view a click is in, and which end of a line or middle of a hole it means. The page is only read here.
import type { SheetView } from '@cad/document';

type P2 = readonly [number, number];

export interface ViewOnSheet {
  readonly view: SheetView;
  /** The lower left corner of the view (mm on paper), and what one mm of the part is on it. */
  readonly corner: P2;
  readonly scale: number;
  readonly wide: number;
  readonly high: number;
  /** Exact places of the part, across and upward: they mend what was rounded on the sheet. */
  readonly exact: readonly [readonly number[], readonly number[]];
  /** Ends of lines and middles of round things (mm on paper). */
  readonly points: readonly P2[];
}

const numbers = (s: string | null): number[] => (s ?? '').split(' ').filter((x) => x !== '').map(Number);

export function viewsOf(svg: Element): ViewOnSheet[] {
  return [...svg.querySelectorAll('g[data-view]')].map((g) => {
    const at = (n: string): number => Number(g.getAttribute(`data-${n}`));
    const ends = [...g.querySelectorAll('path.seen, path.hidden')].flatMap((p) => [...(p.getAttribute('d') ?? '').matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m): P2 => [Number(m[1]), Number(m[2])]));
    const middles = [...g.querySelectorAll('line.middle')].map((l): P2 => [(Number(l.getAttribute('x1')) + Number(l.getAttribute('x2'))) / 2, (Number(l.getAttribute('y1')) + Number(l.getAttribute('y2'))) / 2]);
    return { view: g.getAttribute('data-view') as SheetView, corner: [at('x'), at('y')], scale: at('scale'), wide: at('wide'), high: at('high'), exact: [numbers(g.getAttribute('data-across')), numbers(g.getAttribute('data-upward'))], points: [...middles, ...ends] };
  });
}

/** The view a place lies in, or lies nearest to. */
export function viewAt(views: readonly ViewOnSheet[], p: P2): ViewOnSheet | undefined {
  const far = (v: ViewOnSheet): number => Math.hypot(Math.max(v.corner[0] - p[0], 0, p[0] - v.corner[0] - v.wide), Math.max(p[1] - v.corner[1], 0, v.corner[1] - v.high - p[1]));
  return views.reduce<ViewOnSheet | undefined>((best, v) => (best === undefined || far(v) < far(best) ? v : best), undefined);
}

/** How near a click must be to a point to mean it (mm on paper). */
const REACH = 3;

/** The point a click means. A middle wins over the end of a line that is as near. */
export function pointAt(v: ViewOnSheet, p: P2): P2 | null {
  let best: P2 | null = null;
  let least = REACH;
  for (const q of v.points) {
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d < least - 1e-6) [best, least] = [q, d];
  }
  return best;
}

/** A place on paper in mm of the part, from the lower left corner of the view. */
export function inPart(v: ViewOnSheet, p: P2): [number, number] {
  const raw = [(p[0] - v.corner[0]) / v.scale, (v.corner[1] - p[1]) / v.scale] as const;
  return raw.map((x, k) => {
    // The sheet has hundredths of a mm for its corner and its middles.
    const near = v.exact[k as 0 | 1].find((e) => Math.abs(e - x) < 0.03 / v.scale);
    return near ?? Math.round(x * 100) / 100;
  }) as [number, number];
}
