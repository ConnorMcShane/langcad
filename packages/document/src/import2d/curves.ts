// The curves a 2D import reads, in sketch millimetres, and the rule that turns them into sketch entities (P8-05).
// Pure: no DOM, no geometry kernel, no solver. The DXF and SVG readers both produce these curves; the builder makes the
// sketch entities, with coincident end points merged into one point so that closed outlines stay closed.

import type { SketchEntity } from '../schema/types';

export type Pt = readonly [number, number];

/** One curve in sketch millimetres. An arc runs counter-clockwise from `start` to `end` about `center`. */
export type Curve2D =
  | { readonly kind: 'line'; readonly a: Pt; readonly b: Pt }
  | { readonly kind: 'arc'; readonly center: Pt; readonly radius: number; readonly start: Pt; readonly end: Pt }
  | { readonly kind: 'circle'; readonly center: Pt; readonly radius: number };

/** Two points closer than this are the same point (sketch mm). Matches the sketch's own point tolerance. */
export const MERGE_TOL = 1e-6;

/** Most curves one import may make. Beyond it the file is refused in words, so the solver is not handed an unbounded sketch. */
export const MAX_IMPORT_CURVES = 10000;

/** Something a 2D file holds that this build does not read, counted by kind, in plain words (for example "spline"). */
export interface SkippedKind {
  readonly what: string;
  readonly count: number;
}

/** Turns the curves into sketch entities: point entities for every distinct point, then lines, arcs and circles. */
export function buildSketchEntities(curves: readonly Curve2D[]): SketchEntity[] {
  const points = new PointIndex();
  const lines: SketchEntity[] = [];
  const arcs: SketchEntity[] = [];
  const circles: SketchEntity[] = [];
  let lineN = 0;
  let arcN = 0;
  let circleN = 0;
  for (const c of curves) {
    if (c.kind === 'line') {
      const start = points.id(c.a);
      const end = points.id(c.b);
      if (start === end) continue;
      lines.push({ id: `l${++lineN}`, kind: 'line', start, end });
    } else if (c.kind === 'arc') {
      const center = points.id(c.center);
      const start = points.id(c.start);
      const end = points.id(c.end);
      arcs.push({ id: `a${++arcN}`, kind: 'arc', center, start, end });
    } else {
      const center = points.id(c.center);
      circles.push({ id: `c${++circleN}`, kind: 'circle', center, radius: c.radius });
    }
  }
  return [...points.entities(), ...lines, ...arcs, ...circles];
}

/**
 * Point entities keyed on a grid of MERGE_TOL-sized cells. Two points within MERGE_TOL share one id. The grid has cells
 * wider than the tolerance, so a point's neighbours are always in the nine cells around it.
 */
class PointIndex {
  readonly #cells = new Map<string, { id: string; x: number; y: number }[]>();
  readonly #list: { id: string; x: number; y: number }[] = [];
  readonly #cell = MERGE_TOL * 1000;

  id(p: Pt): string {
    const [x, y] = p;
    const cx = Math.floor(x / this.#cell);
    const cy = Math.floor(y / this.#cell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const q of this.#cells.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (Math.abs(q.x - x) <= MERGE_TOL && Math.abs(q.y - y) <= MERGE_TOL) return q.id;
        }
      }
    }
    const entry = { id: `p${this.#list.length + 1}`, x, y };
    this.#list.push(entry);
    const key = `${cx},${cy}`;
    const bucket = this.#cells.get(key);
    if (bucket) bucket.push(entry);
    else this.#cells.set(key, [entry]);
    return entry.id;
  }

  *entities(): Generator<SketchEntity> {
    for (const p of this.#list) yield { id: p.id, kind: 'point', x: p.x, y: p.y };
  }
}
