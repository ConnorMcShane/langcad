// Adapter from the neutral SketchDef to @salusoft89/planegcs (FreeCAD PlaneGCS compiled to WASM).
// Uses only the public GcsWrapper / GcsSystem API that ships in the package.

import { init_planegcs_module, GcsWrapper, Algorithm } from '@salusoft89/planegcs';
import type { ConstraintDef, SketchDef } from './model.ts';

type Mod = Awaited<ReturnType<typeof init_planegcs_module>>;

let modPromise: Promise<Mod> | null = null;
export function loadModule(): Promise<Mod> {
  if (!modPromise) modPromise = init_planegcs_module() as Promise<Mod>;
  return modPromise;
}

// Translate one neutral constraint into one or more planegcs constraint objects.
// Fix uses two coordinate constraints; ids get a '#x' / '#y' suffix that is stripped on report.
function toPlanegcs(c: ConstraintDef): Record<string, unknown>[] {
  switch (c.kind) {
    case 'coincident': return [{ id: c.id, type: 'p2p_coincident', p1_id: c.a, p2_id: c.b }];
    case 'horizontal': return [{ id: c.id, type: 'horizontal_l', l_id: c.l }];
    case 'vertical': return [{ id: c.id, type: 'vertical_l', l_id: c.l }];
    case 'parallel': return [{ id: c.id, type: 'parallel', l1_id: c.l1, l2_id: c.l2 }];
    case 'perpendicular': return [{ id: c.id, type: 'perpendicular_ll', l1_id: c.l1, l2_id: c.l2 }];
    case 'equal_length': return [{ id: c.id, type: 'equal_length', l1_id: c.l1, l2_id: c.l2 }];
    case 'tangent_lc': return [{ id: c.id, type: 'tangent_lc', l_id: c.l, c_id: c.circle }];
    case 'distance': return [{ id: c.id, type: 'p2p_distance', p1_id: c.a, p2_id: c.b, distance: c.d }];
    // Observed: planegcs enforces param2 - param1 = difference (the first attempt, with param1 = b,
    // gave x1 = -40 for a +40 dimension). So param1 = a and param2 = b gives x_b - x_a = d.
    case 'hdist': return [{ id: c.id, type: 'difference', param1: { o_id: c.a, prop: 'x' }, param2: { o_id: c.b, prop: 'x' }, difference: c.d }];
    case 'vdist': return [{ id: c.id, type: 'difference', param1: { o_id: c.a, prop: 'y' }, param2: { o_id: c.b, prop: 'y' }, difference: c.d }];
    case 'radius': return [{ id: c.id, type: 'circle_radius', c_id: c.circle, radius: c.r }];
    case 'fix': return [
      { id: `${c.id}#x`, type: 'coordinate_x', p_id: c.p, x: c.x },
      { id: `${c.id}#y`, type: 'coordinate_y', p_id: c.p, y: c.y },
    ];
  }
}

export interface PgBuild {
  gcs: GcsWrapper;
  mod: Mod;
  buildMs: number;
}

// Build a planegcs sketch. Points first (lines and circles reference them), then geometry, then
// constraints. `dragPoint` adds temporary coordinate constraints driven by sketch params, which is
// the FreeCAD-style way to drag: temporary constraints give way where they conflict.
export function build(mod: Mod, sk: SketchDef, dragPoint?: string): PgBuild {
  const t0 = performance.now();
  const gcs = new GcsWrapper(new mod.GcsSystem(), mod);
  for (const p of sk.points) gcs.push_primitive({ id: p.id, type: 'point', x: p.x, y: p.y, fixed: false } as never);
  for (const l of sk.lines) gcs.push_primitive({ id: l.id, type: 'line', p1_id: l.p1, p2_id: l.p2 } as never);
  for (const c of sk.circles) gcs.push_primitive({ id: c.id, type: 'circle', c_id: c.c, radius: c.r } as never);
  if (dragPoint) {
    const p = sk.points.find((q) => q.id === dragPoint)!;
    gcs.push_sketch_param('dragx', p.x);
    gcs.push_sketch_param('dragy', p.y);
    gcs.push_primitive({ id: '__dragx', type: 'coordinate_x', p_id: dragPoint, x: 'dragx', temporary: true } as never);
    gcs.push_primitive({ id: '__dragy', type: 'coordinate_y', p_id: dragPoint, y: 'dragy', temporary: true } as never);
  }
  for (const c of sk.constraints) for (const o of toPlanegcs(c)) gcs.push_primitive(o as never);
  return { gcs, mod, buildMs: performance.now() - t0 };
}

export interface PgSolve {
  status: number;
  timeMs: number;
  dof: number;
  conflicting: string[];
  redundant: string[];
  partiallyRedundant: string[];
  values: Record<string, number[]>;  // point id -> [x,y]; circle id -> [r]
}

function neutralId(id: string): string {
  return id.split('#')[0];
}

export function solve(b: PgBuild, sk: SketchDef, algorithm: Algorithm = Algorithm.DogLeg): PgSolve {
  const t0 = performance.now();
  const status = b.gcs.solve(algorithm);
  const timeMs = performance.now() - t0;
  b.gcs.apply_solution();
  return {
    status,
    timeMs,
    dof: b.gcs.gcs.dof(),
    conflicting: uniq(b.gcs.get_gcs_conflicting_constraints().map(neutralId)),
    redundant: uniq(b.gcs.get_gcs_redundant_constraints().map(neutralId)),
    partiallyRedundant: uniq(b.gcs.get_gcs_partially_redundant_constraints().map(neutralId)),
    values: readValues(b, sk),
  };
}

function uniq<T>(a: T[]): T[] { return [...new Set(a)]; }

export function readValues(b: PgBuild, sk: SketchDef): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const p of sk.points) {
    const o = b.gcs.sketch_index.get_primitive(p.id) as { x: number; y: number };
    out[p.id] = [o.x, o.y];
  }
  for (const c of sk.circles) {
    const o = b.gcs.sketch_index.get_primitive(c.id) as { radius: number };
    out[c.id] = [o.radius];
  }
  return out;
}

// Flatten planegcs output into the neutral variable order used by the shared residual evaluator.
export function toVector(values: Record<string, number[]>, sk: SketchDef, n: number, px: Map<string, number>, rad: Map<string, number>): number[] {
  const v = new Array<number>(n).fill(0);
  for (const p of sk.points) { const i = px.get(p.id)!; v[i] = values[p.id][0]; v[i + 1] = values[p.id][1]; }
  for (const c of sk.circles) v[rad.get(c.id)!] = values[c.id][0];
  return v;
}

export { Algorithm };
