// A sketch in which every point has its stated place and every circle its stated size leaves nothing to solve. The answer is what was
// stated. The constraint solver would find the same, but it needs a matrix with a row for each point: a gear wheel of 30 teeth took
// all of its memory.

import type { SolveRequest, SolveResult } from '@cad/document';

/** How far the two ends of an arc may differ in their distance to its center (mm). The solver allows about the same. */
const ROUND = 1e-6;

/** The solved sketch, or null when there is something to solve or to report. */
export function solvePinned(r: SolveRequest): SolveResult | null {
  const points = new Map(r.entities.flatMap((e) => (e.kind === 'point' ? [[e.id, { x: e.x, y: e.y }] as const] : [])));
  const held = new Set<string>();
  const sizes = new Map<string, number>();
  for (const { constraint: c } of r.constraints) {
    if (c.kind === 'fixed' && c.point.point === 'self' && points.has(c.point.entity) && !held.has(c.point.entity)) held.add(c.point.entity);
    else if ((c.kind === 'diameter' || c.kind === 'radius') && c.value > 0 && !sizes.has(c.entity)) sizes.set(c.entity, c.kind === 'radius' ? c.value : c.value / 2);
    else return null;
  }
  if (held.size !== points.size) return null;
  const radii: Record<string, number> = {};
  for (const e of r.entities) {
    if (e.kind === 'point') continue;
    if (e.kind === 'line') {
      if (!points.has(e.start) || !points.has(e.end)) return null;
    } else if (e.kind === 'circle') {
      const size = sizes.get(e.id);
      if (size === undefined || !points.has(e.center)) return null;
      radii[e.id] = size;
      sizes.delete(e.id);
    } else if (e.kind === 'arc') {
      const [c, s, t] = [points.get(e.center), points.get(e.start), points.get(e.end)];
      if (!c || !s || !t) return null;
      const [a, b] = [Math.hypot(s.x - c.x, s.y - c.y), Math.hypot(t.x - c.x, t.y - c.y)];
      if (a < ROUND || Math.abs(a - b) > ROUND) return null;
      radii[e.id] = a;
    } else return null;
  }
  // A size on something else than a circle: the solver says what it thinks of it.
  if (sizes.size > 0) return null;
  return { status: 'solved', dof: 0, points: Object.fromEntries(points), radii, redundant: [], conflicting: [], diagnostics: [], mobility: Object.fromEntries(r.entities.map((e) => [e.id, 0])) };
}
