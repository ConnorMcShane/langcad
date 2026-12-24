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

/**
 * Takes the circles out that have a stated middle and a stated size, and that nothing else refers to, such as the holes of a grid.
 * They need no solving, and each would make the solver's matrix larger: 300 holes in a plate took all of its memory. Null when
 * there are none.
 */
export function withoutPinnedCircles(r: SolveRequest): { readonly rest: SolveRequest; readonly solved: Pick<SolveResult, 'points' | 'radii' | 'mobility'> } | null {
  const uses = new Map<string, number>();
  const use = (id: string): void => void uses.set(id, (uses.get(id) ?? 0) + 1);
  const known = new Set(r.entities.map((e) => e.id));
  for (const e of r.entities) for (const [key, v] of Object.entries(e)) if (key !== 'id' && typeof v === 'string' && known.has(v)) use(v);
  // Every place in a constraint that names an entity counts, whatever its kind is.
  const walk = (v: unknown): void => {
    if (typeof v === 'string') {
      if (known.has(v)) use(v);
    } else if (v !== null && typeof v === 'object') Object.values(v).forEach(walk);
  };
  const held = new Set<string>();
  const sizes = new Map<string, number>();
  for (const { constraint: c } of r.constraints) {
    walk(c);
    if (c.kind === 'fixed' && c.point.point === 'self') held.add(c.point.entity);
    if ((c.kind === 'diameter' || c.kind === 'radius') && c.value > 0) sizes.set(c.entity, c.kind === 'radius' ? c.value : c.value / 2);
  }
  const at = new Map(r.entities.flatMap((e) => (e.kind === 'point' ? [[e.id, e] as const] : [])));
  const points: Record<string, { x: number; y: number }> = {};
  const radii: Record<string, number> = {};
  const out = new Set<string>();
  for (const e of r.entities) {
    if (e.kind !== 'circle') continue;
    const [center, size] = [at.get(e.center), sizes.get(e.id)];
    // The middle is used by its circle and by what fixes it, and the circle by its size.
    if (!center || size === undefined || !held.has(center.id) || uses.get(center.id) !== 2 || uses.get(e.id) !== 1) continue;
    points[center.id] = { x: center.x, y: center.y };
    radii[e.id] = size;
    out.add(center.id).add(e.id);
  }
  if (out.size === 0) return null;
  const constraints = r.constraints.filter(({ constraint: c }) => !(c.kind === 'fixed' && out.has(c.point.entity)) && !((c.kind === 'diameter' || c.kind === 'radius') && out.has(c.entity)));
  return { rest: { ...r, entities: r.entities.filter((e) => !out.has(e.id)), constraints }, solved: { points, radii, mobility: Object.fromEntries([...out].map((id) => [id, 0])) } };
}
