// Neutral 2D sketch model shared by the custom LM solver and the planegcs adapter.
// The residual evaluator in this file is the single yardstick used to judge BOTH solvers'
// output, so residuals are comparable even though the solvers' internals differ.

export interface PointDef { id: string; x: number; y: number; }
export interface LineDef { id: string; p1: string; p2: string; }
export interface CircleDef { id: string; c: string; r: number; }

export type ConstraintDef =
  | { id: string; kind: 'coincident'; a: string; b: string }
  | { id: string; kind: 'horizontal'; l: string }
  | { id: string; kind: 'vertical'; l: string }
  | { id: string; kind: 'parallel'; l1: string; l2: string }
  | { id: string; kind: 'perpendicular'; l1: string; l2: string }
  | { id: string; kind: 'equal_length'; l1: string; l2: string }
  | { id: string; kind: 'tangent_lc'; l: string; circle: string }
  | { id: string; kind: 'distance'; a: string; b: string; d: number }
  | { id: string; kind: 'hdist'; a: string; b: string; d: number } // x_b - x_a = d
  | { id: string; kind: 'vdist'; a: string; b: string; d: number } // y_b - y_a = d
  | { id: string; kind: 'radius'; circle: string; r: number }
  | { id: string; kind: 'fix'; p: string; x: number; y: number };

export interface SketchDef {
  name: string;
  points: PointDef[];
  lines: LineDef[];
  circles: CircleDef[];
  constraints: ConstraintDef[];
  // Known-good solution used only for reporting (not given to solvers).
  truth?: Record<string, number[]>;
}

export interface Layout {
  n: number;
  px: Map<string, number>;   // index of x; y is at +1
  rad: Map<string, number>;  // index of circle radius variable
  names: string[];
}

const EPS = 1e-12;

export function layout(sk: SketchDef): Layout {
  const px = new Map<string, number>();
  const rad = new Map<string, number>();
  const names: string[] = [];
  let n = 0;
  for (const p of sk.points) { px.set(p.id, n); names.push(`${p.id}.x`, `${p.id}.y`); n += 2; }
  for (const c of sk.circles) { rad.set(c.id, n); names.push(`${c.id}.r`); n += 1; }
  return { n, px, rad, names };
}

export function initialValues(sk: SketchDef, lay: Layout): number[] {
  const v = new Array<number>(lay.n).fill(0);
  for (const p of sk.points) {
    const i = lay.px.get(p.id)!;
    v[i] = p.x;
    v[i + 1] = p.y;
  }
  for (const c of sk.circles) v[lay.rad.get(c.id)!] = c.r;
  return v;
}

function pointOf(lay: Layout, v: number[], id: string): [number, number] {
  const i = lay.px.get(id);
  if (i === undefined) throw new Error(`unknown point ${id}`);
  return [v[i], v[i + 1]];
}

// Id lookups are cached per sketch so Jacobian evaluation stays linear in sketch size.
const lookupCache = new WeakMap<SketchDef, { lines: Map<string, LineDef>; circles: Map<string, CircleDef> }>();
function lookups(sk: SketchDef) {
  let c = lookupCache.get(sk);
  if (!c) {
    c = { lines: new Map(sk.lines.map((l) => [l.id, l])), circles: new Map(sk.circles.map((q) => [q.id, q])) };
    lookupCache.set(sk, c);
  }
  return c;
}

function lineEnds(sk: SketchDef, lay: Layout, v: number[], id: string): [[number, number], [number, number]] {
  const l = lookups(sk).lines.get(id);
  if (!l) throw new Error(`unknown line ${id}`);
  return [pointOf(lay, v, l.p1), pointOf(lay, v, l.p2)];
}

function circleCentre(sk: SketchDef, lay: Layout, v: number[], id: string): [number, number] {
  const c = lookups(sk).circles.get(id);
  if (!c) throw new Error(`unknown circle ${id}`);
  return pointOf(lay, v, c.c);
}

const len = (x: number, y: number) => Math.hypot(x, y);

// Residual rows for one constraint. Each row is zero when the constraint is satisfied.
// Parallel/perpendicular rows are normalised so they are dimensionless.
export function constraintRows(c: ConstraintDef, sk: SketchDef, lay: Layout, v: number[]): number[] {
  switch (c.kind) {
    case 'coincident': {
      const a = pointOf(lay, v, c.a), b = pointOf(lay, v, c.b);
      return [a[0] - b[0], a[1] - b[1]];
    }
    case 'horizontal': {
      const [p, q] = lineEnds(sk, lay, v, c.l);
      return [p[1] - q[1]];
    }
    case 'vertical': {
      const [p, q] = lineEnds(sk, lay, v, c.l);
      return [p[0] - q[0]];
    }
    case 'parallel': {
      const [p1, q1] = lineEnds(sk, lay, v, c.l1), [p2, q2] = lineEnds(sk, lay, v, c.l2);
      const d1 = [q1[0] - p1[0], q1[1] - p1[1]], d2 = [q2[0] - p2[0], q2[1] - p2[1]];
      const cr = d1[0] * d2[1] - d1[1] * d2[0];
      return [cr / (len(d1[0], d1[1]) * len(d2[0], d2[1]) + EPS)];
    }
    case 'perpendicular': {
      const [p1, q1] = lineEnds(sk, lay, v, c.l1), [p2, q2] = lineEnds(sk, lay, v, c.l2);
      const d1 = [q1[0] - p1[0], q1[1] - p1[1]], d2 = [q2[0] - p2[0], q2[1] - p2[1]];
      const dt = d1[0] * d2[0] + d1[1] * d2[1];
      return [dt / (len(d1[0], d1[1]) * len(d2[0], d2[1]) + EPS)];
    }
    case 'equal_length': {
      const [p1, q1] = lineEnds(sk, lay, v, c.l1), [p2, q2] = lineEnds(sk, lay, v, c.l2);
      return [len(q1[0] - p1[0], q1[1] - p1[1]) - len(q2[0] - p2[0], q2[1] - p2[1])];
    }
    case 'tangent_lc': {
      const [p, q] = lineEnds(sk, lay, v, c.l);
      const cen = circleCentre(sk, lay, v, c.circle);
      const r = v[lay.rad.get(c.circle)!];
      const dx = q[0] - p[0], dy = q[1] - p[1];
      const cr = (cen[0] - p[0]) * dy - (cen[1] - p[1]) * dx;
      return [Math.abs(cr) / (len(dx, dy) + EPS) - r];
    }
    case 'distance': {
      const a = pointOf(lay, v, c.a), b = pointOf(lay, v, c.b);
      return [len(b[0] - a[0], b[1] - a[1]) - c.d];
    }
    case 'hdist': {
      const a = pointOf(lay, v, c.a), b = pointOf(lay, v, c.b);
      return [(b[0] - a[0]) - c.d];
    }
    case 'vdist': {
      const a = pointOf(lay, v, c.a), b = pointOf(lay, v, c.b);
      return [(b[1] - a[1]) - c.d];
    }
    case 'radius':
      return [v[lay.rad.get(c.circle)!] - c.r];
    case 'fix': {
      const p = pointOf(lay, v, c.p);
      return [p[0] - c.x, p[1] - c.y];
    }
  }
}

// Number of residual rows a constraint contributes (used for DOF bookkeeping in the report).
export function rowCount(c: ConstraintDef): number {
  return c.kind === 'coincident' || c.kind === 'fix' ? 2 : 1;
}

export function maxAbs(a: number[]): number {
  let m = 0;
  for (const x of a) { const ax = Math.abs(x); if (ax > m) m = ax; }
  return m;
}

// ---- Example sketches -------------------------------------------------------------

// Deterministic PRNG so every run and both solvers see identical perturbations.
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rectangleBase(name: string, extra: ConstraintDef[], includeHeight: boolean): SketchDef {
  // Rough starting positions (the solver must find the dimensioned rectangle).
  const points: PointDef[] = [
    { id: 'P0', x: 0.3, y: -0.2 },
    { id: 'P1', x: 35, y: 3 },
    { id: 'P2', x: 42, y: 25 },
    { id: 'P3', x: -2, y: 28 },
  ];
  const lines: LineDef[] = [
    { id: 'L0', p1: 'P0', p2: 'P1' },
    { id: 'L1', p1: 'P1', p2: 'P2' },
    { id: 'L2', p1: 'P2', p2: 'P3' },
    { id: 'L3', p1: 'P3', p2: 'P0' },
  ];
  const constraints: ConstraintDef[] = [
    { id: 'fix0', kind: 'fix', p: 'P0', x: 0, y: 0 },
    { id: 'h0', kind: 'horizontal', l: 'L0' },
    { id: 'v1', kind: 'vertical', l: 'L1' },
    { id: 'h2', kind: 'horizontal', l: 'L2' },
    { id: 'v3', kind: 'vertical', l: 'L3' },
    { id: 'w40', kind: 'hdist', a: 'P0', b: 'P1', d: 40 },
  ];
  if (includeHeight) constraints.push({ id: 'hgt30', kind: 'vdist', a: 'P0', b: 'P3', d: 30 });
  constraints.push(...extra);
  return {
    name, points, lines, circles: [], constraints,
    truth: { P0: [0, 0], P1: [40, 0], P2: [40, 30], P3: [0, 30] },
  };
}

// 100-line chain. Lines alternate horizontal (even) and vertical (odd), each 10 long, first point
// fixed. Fully constrained: 202 variables, 202 equations. Without the H/V constraints the
// chain has 100 DOF, which is used for the drag test.
export function chain(nLines: number, withHV: boolean, noiseSeed = 7, noise = 1.0): SketchDef {
  const rnd = mulberry32(noiseSeed);
  const jitter = () => (rnd() * 2 - 1) * noise;
  const points: PointDef[] = [];
  const truth: Record<string, number[]> = {};
  let tx = 0, ty = 0;
  for (let i = 0; i <= nLines; i++) {
    truth[`p${i}`] = [tx, ty];
    points.push({ id: `p${i}`, x: i === 0 ? 0.0 : tx + jitter(), y: i === 0 ? 0.0 : ty + jitter() });
    if (i < nLines) {
      if (i % 2 === 0) tx += 10; else ty += 10;
    }
  }
  const lines: LineDef[] = [];
  const constraints: ConstraintDef[] = [{ id: 'fix0', kind: 'fix', p: 'p0', x: 0, y: 0 }];
  for (let i = 0; i < nLines; i++) {
    lines.push({ id: `l${i}`, p1: `p${i}`, p2: `p${i + 1}` });
    constraints.push({ id: `len${i}`, kind: 'distance', a: `p${i}`, b: `p${i + 1}`, d: 10 });
    if (withHV) {
      constraints.push(i % 2 === 0
        ? { id: `h${i}`, kind: 'horizontal', l: `l${i}` }
        : { id: `v${i}`, kind: 'vertical', l: `l${i}` });
    }
  }
  return { name: `chain${nLines}${withHV ? '_fully' : '_under'}`, points, lines, circles: [], constraints, truth: { ...truth } };
}

export function allCases(): SketchDef[] {
  const full = rectangleBase('rect_fully_constrained', [], true);
  const under = rectangleBase('rect_under_constrained', [], false);
  const redundant = rectangleBase('rect_redundant_parallel', [{ id: 'par', kind: 'parallel', l1: 'L0', l2: 'L2' }], true);
  const conflict = rectangleBase('rect_conflicting_distances', [{ id: 'dist50', kind: 'distance', a: 'P0', b: 'P1', d: 50 }], true);

  // Line tangent to a circle. Centre and radius fixed, P0 fixed, |P0P1| = 25 and L tangent to circle.
  const tangent: SketchDef = {
    name: 'line_tangent_to_circle',
    points: [
      { id: 'C', x: 0, y: 0 },
      { id: 'P0', x: -20, y: 0 },
      { id: 'P1', x: -5, y: 9 },
    ],
    lines: [{ id: 'L', p1: 'P0', p2: 'P1' }],
    circles: [{ id: 'K', c: 'C', r: 10 }],
    constraints: [
      { id: 'fixC', kind: 'fix', p: 'C', x: 0, y: 0 },
      { id: 'radK', kind: 'radius', circle: 'K', r: 10 },
      { id: 'fixP0', kind: 'fix', p: 'P0', x: -20, y: 0 },
      { id: 'len25', kind: 'distance', a: 'P0', b: 'P1', d: 25 },
      { id: 'tan', kind: 'tangent_lc', l: 'L', circle: 'K' },
    ],
    truth: { P1: [1.6506, 12.5] },
  };

  return [full, under, redundant, conflict, tangent, chain(100, true), chain(100, false)];
}
