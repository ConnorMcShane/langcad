// Planted-consistent sketch generator (ADR-009 evaluation). Every constraint holds at the planted geometry, so every
// sketch it makes is consistent by construction. Ported from the reviewer's probe generator; the horizontal and vertical
// distance gadget now skips a pair with the same point twice (it used to pick one point for both ends).
// Test-only: it is imported by the planted-sketch tests, never by the solver.

/* eslint-disable @typescript-eslint/no-explicit-any */

// Planted-solution generator, independent of the author's fuzz. Every constraint is true at the planted geometry.
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
type Any = any;

export function gen(seed: number) {
  const r = rng(seed);
  const sc = Math.pow(10, -1 + 4 * r()); // 0.1 to 1000 mm, log-uniform
  const ents: Any[] = [];
  const cons: Any[] = [];
  const pos = new Map<string, { x: number; y: number }>();
  const lines: { id: string; a: string; b: string }[] = [];
  const circles: { id: string; r: number }[] = [];
  const pts: string[] = [];
  const cnt = { p: 0, l: 0, o: 0, a: 0, k: 0 };
  const addPt = (x: number, y: number) => { const id = `p${cnt.p++}`; pos.set(id, { x, y }); ents.push({ id, kind: 'point', x, y }); pts.push(id); return id; };
  const addLine = (a: string, b: string) => { const id = `l${cnt.l++}`; ents.push({ id, kind: 'line', start: a, end: b }); lines.push({ id, a, b }); return id; };
  const con = (constraint: Any) => cons.push({ id: `c${cnt.k++}`, enabled: true, constraint });
  const xy = (id: string) => pos.get(id)!;
  const pick = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)]!;
  const rp = () => addPt(r() * 10, r() * 10);
  const dirOf = (l: { a: string; b: string }) => ({ dx: xy(l.b).x - xy(l.a).x, dy: xy(l.b).y - xy(l.a).y });
  const gadgets: (() => void)[] = [
    () => { // free line, horizontal, or vertical
      const a = rp(); const pa = xy(a); const len = 1 + 9 * r(); const k = r(); let b: string; let id: string;
      if (k < 0.3) { b = addPt(pa.x + len, pa.y); id = addLine(a, b); con({ kind: 'horizontal', line: id }); }
      else if (k < 0.6) { b = addPt(pa.x, pa.y + len); id = addLine(a, b); con({ kind: 'vertical', line: id }); }
      else { const t = 2 * Math.PI * r(); b = addPt(pa.x + len * Math.cos(t), pa.y + len * Math.sin(t)); id = addLine(a, b); }
      if (r() < 0.6) con({ kind: 'distance', a: S(a), b: S(b), value: Math.hypot(xy(b).x - pa.x, xy(b).y - pa.y) });
    },
    () => { // perpendicular line from an endpoint
      const L = pick(lines); const pb = xy(L.b); const { dx, dy } = dirOf(L); const d = Math.hypot(dx, dy); const k = 1 + 5 * r();
      const c = addPt(pb.x - (dy / d) * k, pb.y + (dx / d) * k); const id = addLine(L.b, c);
      con({ kind: 'perpendicular', a: L.id, b: id });
    },
    () => { // parallel, free position
      const L = pick(lines); const { dx, dy } = dirOf(L); const D = rp(); const lam = 0.5 + r(); const pd = xy(D);
      const E = addPt(pd.x + lam * dx, pd.y + lam * dy); const id = addLine(D, E);
      con({ kind: 'parallel', a: L.id, b: id });
    },
    () => { // equal length, free position and direction
      const L = pick(lines); const { dx, dy } = dirOf(L); const len = Math.hypot(dx, dy); const D = rp(); const pd = xy(D);
      const t = 2 * Math.PI * r(); const E = addPt(pd.x + len * Math.cos(t), pd.y + len * Math.sin(t)); const id = addLine(D, E);
      con({ kind: 'equal', a: L.id, b: id });
    },
    () => { // angle to a new line from an endpoint
      const L = pick(lines); const pb = xy(L.b); const len = 1 + 4 * r(); const t = 2 * Math.PI * r();
      const E = addPt(pb.x + len * Math.cos(t), pb.y + len * Math.sin(t)); const id = addLine(L.b, E);
      const a = dirOf(L); const b = dirOf({ a: L.b, b: E } as Any);
      const c = a.dx * b.dy - a.dy * b.dx; const s = a.dx * b.dx + a.dy * b.dy;
      con({ kind: 'angle', a: L.id, b: id, value: Math.atan2(c, s) });
    },
    () => { // circle tangent to a line
      const L = pick(lines); const pa = xy(L.a); const { dx, dy } = dirOf(L); const d = Math.hypot(dx, dy);
      const tf = 0.2 + 0.6 * r(); const f = { x: pa.x + tf * dx, y: pa.y + tf * dy };
      const rad = 0.5 + 2 * r(); const O = addPt(f.x - (dy / d) * rad, f.y + (dx / d) * rad);
      const cid = `o${cnt.o++}`; ents.push({ id: cid, kind: 'circle', center: O, radius: rad }); circles.push({ id: cid, r: rad });
      con({ kind: 'tangent', a: L.id, b: cid });
      if (r() < 0.5) con({ kind: 'radius', entity: cid, value: rad });
    },
    () => { // arc with radius, optionally chord
      const O = rp(); const rad = 0.5 + 2 * r(); const a0 = 2 * Math.PI * r(); const sw = 0.3 + 1.5 * r(); const po = xy(O);
      const Sx = addPt(po.x + rad * Math.cos(a0), po.y + rad * Math.sin(a0));
      const Ex = addPt(po.x + rad * Math.cos(a0 + sw), po.y + rad * Math.sin(a0 + sw));
      const aid = `a${cnt.a++}`; ents.push({ id: aid, kind: 'arc', center: O, start: Sx, end: Ex });
      if (r() < 0.7) con({ kind: 'radius', entity: aid, value: rad });
      else con({ kind: 'distance', a: S(Sx), b: S(Ex), value: 2 * rad * Math.sin(sw / 2) });
    },
    () => { // point symmetric to another about a line
      const L = pick(lines); const pa = xy(L.a); const { dx, dy } = dirOf(L); const Pq = rp(); const pp = xy(Pq);
      const t = ((pp.x - pa.x) * dx + (pp.y - pa.y) * dy) / (dx * dx + dy * dy);
      const Q = addPt(2 * (pa.x + t * dx) - pp.x, 2 * (pa.y + t * dy) - pp.y);
      con({ kind: 'symmetric', a: S(Pq), b: S(Q), about: L.id });
    },
    () => { // midpoint of a line
      const L = pick(lines); const pa = xy(L.a), pb = xy(L.b);
      const M = addPt((pa.x + pb.x) / 2, (pa.y + pb.y) / 2); con({ kind: 'midpoint', point: S(M), line: L.id });
    },
    () => { // coincident copy of a point
      const Pq = pick(pts); const Q = addPt(xy(Pq).x, xy(Pq).y); con({ kind: 'coincident', a: S(Pq), b: S(Q) });
    },
    () => { // horizontal or vertical distance between two points
      const u = pick(pts), v = pick(pts);
      if (u === v) return; // the gadget needs two different points (generator fix, round 4)
      const pu = xy(u), pv = xy(v);
      const horiz = r() < 0.5; const [a, b] = (horiz ? pv.x >= pu.x : pv.y >= pu.y) ? [u, v] : [v, u];
      const pa = xy(a), pb = xy(b);
      if (horiz) con({ kind: 'horizontalDistance', a: S(a), b: S(b), value: pb.x - pa.x });
      else con({ kind: 'verticalDistance', a: S(a), b: S(b), value: pb.y - pa.y });
    },
    () => { // distance from a point to a line
      const L = pick(lines); const pa = xy(L.a); const { dx, dy } = dirOf(L); const Pq = rp(); const pp = xy(Pq);
      const cross = (pp.x - pa.x) * dy - (pp.y - pa.y) * dx; con({ kind: 'distance', a: S(Pq), line: L.id, value: Math.abs(cross) / Math.hypot(dx, dy) });
    },
    () => { // collinear segment on a line
      const L = pick(lines); const pa = xy(L.a); const { dx, dy } = dirOf(L); const t1 = -0.5 + 2 * r(); const t2 = t1 + 0.5 + r();
      const E = addPt(pa.x + t1 * dx, pa.y + t1 * dy); const F = addPt(pa.x + t2 * dx, pa.y + t2 * dy); const id = addLine(E, F);
      con({ kind: 'collinear', a: L.id, b: id });
    },
    () => { con({ kind: 'fixed', point: S(pick(pts)) }); },
    () => { // equal radius circle at a new centre
      const c = pick(circles); const O = rp(); const cid = `o${cnt.o++}`; ents.push({ id: cid, kind: 'circle', center: O, radius: c.r });
      circles.push({ id: cid, r: c.r }); con({ kind: 'equal', a: c.id, b: cid });
    },
    () => { const c = pick(circles); con({ kind: 'diameter', entity: c.id, value: 2 * c.r }); },
  ];
  const needs = (i: number) => (i === 0 || i === 6 || i === 3 || i === 2 || i === 1 || i === 7 || i === 8 || i === 10 || i === 11 || i === 12 || i === 13 || i === 15 || i === 16) ? lines.length > 0 : false;
  const target = 5 + Math.floor(r() * 56);
  gadgets[0]!();
  for (let guard = 0; cons.length < target && guard < 400; guard++) {
    const gi = Math.floor(r() * gadgets.length);
    const usesLine = [1, 2, 3, 4, 5, 7, 8, 11, 12].includes(gi);
    const usesCircle = [14, 15].includes(gi);
    if (usesLine && lines.length === 0) continue;
    if (usesCircle && circles.length === 0) continue;
    if (needs(-1)) continue;
    gadgets[gi]!();
  }
  // Sketch is anchored by fixing one point, at random, with probability 0.6.
  if (r() < 0.6) con({ kind: 'fixed', point: S(pts[0]!) });
  cons.splice(target);
  // Scale to the sketch size: points, circle radii and length-valued constraints.
  for (const e of ents) {
    if (e.kind === 'point') { e.x *= sc; e.y *= sc; }
    if (e.kind === 'circle') e.radius *= sc;
  }
  const LEN = new Set(['distance', 'horizontalDistance', 'verticalDistance', 'radius', 'diameter']);
  for (const c of cons) if (LEN.has(c.constraint.kind)) c.constraint.value = c.constraint.value * sc;
  return { ents, cons, sc, rnd: rng(seed * 2654435761 + 1) };
}

/**
 * A start perturbation: points move, circle radii rescale, arc ends are re-projected. Points named by a `fixed`
 * constraint do not move: a fixed point's drawn position is its constraint's target, so moving it would change the
 * sketch (round 4: moving them made the sketches inconsistent, which the rules correctly reported).
 */
export function perturb(ents: Any[], mode: 'small' | 'large', rnd: () => number, pinned: ReadonlySet<string> = new Set()): Any[] {
  const xs = ents.filter((e) => e.kind === 'point');
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of xs) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
  const ext = Math.max(maxX - minX, maxY - minY, 1e-12);
  // The centre of an arc with a pinned end keeps its planted position: the pinned end cannot move to fit a new centre,
  // so the arc's radius is set by that end (round 4: moving the centre left the arc invalid for the validator).
  const keepCentre = new Set<string>();
  for (const a of ents) if (a.kind === 'arc' && (pinned.has(a.start) || pinned.has(a.end))) keepCentre.add(a.center);
  const out = ents.map((e) => {
    // A copy, never the same object: the arc re-projection below writes into these objects, and the planted sketch must not change.
    if (e.kind === 'point' && pinned.has(e.id)) return { ...e };
    if (e.kind === 'point' && keepCentre.has(e.id)) return { ...e };
    if (e.kind === 'point') {
      const k = mode === 'small' ? 0.03 : 1;
      return { ...e, x: e.x + (2 * rnd() - 1) * k * ext, y: e.y + (2 * rnd() - 1) * k * ext };
    }
    if (e.kind === 'circle') return { ...e, radius: mode === 'small' ? e.radius * (1 + (2 * rnd() - 1) * 0.03) : e.radius * (0.3 + 2.7 * rnd()) };
    return e;
  });
  // Arc end points stay on the arc: a normal edit moves them along the circle, so the start and end are projected
  // onto one radius about the (perturbed) centre. Without this the validator refuses the drawing, which is not the case here.
  const byId = new Map(out.map((e) => [e.id, e] as const));
  for (const a of out) {
    if (a.kind !== 'arc') continue;
    const c = byId.get(a.center), s0 = byId.get(a.start), e0 = byId.get(a.end);
    if (pinned.has(s0.id) && pinned.has(e0.id)) continue;
    const pinnedEnd = pinned.has(s0.id) ? s0 : pinned.has(e0.id) ? e0 : null;
    // Radius: the pinned end's distance when one end is pinned, else the mean of both ends.
    const rr = pinnedEnd
      ? Math.hypot(pinnedEnd.x - c.x, pinnedEnd.y - c.y)
      : (Math.hypot(s0.x - c.x, s0.y - c.y) + Math.hypot(e0.x - c.x, e0.y - c.y)) / 2;
    for (const q of [s0, e0]) {
      // A pinned point stays where its fixed constraint puts it (round 4: projecting it changed the sketch).
      if (pinned.has(q.id)) continue;
      const d = Math.hypot(q.x - c.x, q.y - c.y) || 1;
      q.x = c.x + (q.x - c.x) * rr / d; q.y = c.y + (q.y - c.y) * rr / d;
    }
  }
  return out;
}


const S = (id: string) => ({ entity: id, point: 'self' as const });

export interface Planted {
  readonly entities: Any[];
  readonly constraints: Any[];
  /** Points that a `fixed` constraint names. They are not moved by a start perturbation. */
  readonly fixed: ReadonlySet<string>;
  /** Scale of the sketch in mm (log-uniform between 0.1 and 1000). */
  readonly sc: number;
}

/** The planted sketch for a seed. Consistent by construction: its planted geometry satisfies every constraint. */
export function planted(seed: number): Planted {
  const g = gen(seed);
  const fixed = new Set<string>();
  for (const c of g.cons) if (c.constraint.kind === 'fixed') fixed.add(c.constraint.point.entity);
  return { entities: g.ents, constraints: g.cons, sc: g.sc, fixed };
}

export { S };

/** A planted point cloud with distance constraints on a random graph (consistent by construction). Test-only. */
// A planted point cloud with distance constraints on a random graph (consistent by construction).
export function pointCloud(seed: number) {
  const r = rng(seed);
  const n = 4 + Math.floor(r() * 4);
  const pts = Array.from({ length: n }, () => ({ x: r() * 100, y: r() * 100 }));
  const edges = new Set<string>();
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (r() < 0.5) edges.add(`${i},${j}`);
  const c = Math.floor(r() * n);
  for (const j of [(c + 1) % n, (c + 2) % n]) edges.add(c < j ? `${c},${j}` : `${j},${c}`);
  const entities: Any[] = pts.map((q, i) => ({ id: `p${i}`, kind: 'point', x: q.x, y: q.y }));
  const constraints: Any[] = [];
  for (const e of edges) {
    const [i, j] = e.split(',').map(Number) as [number, number];
    constraints.push({ id: `e${i}_${j}`, enabled: true, constraint: { kind: 'distance', a: { entity: `p${i}`, point: 'self' }, b: { entity: `p${j}`, point: 'self' }, value: Math.hypot(pts[i]!.x - pts[j]!.x, pts[i]!.y - pts[j]!.y) } });
  }
  if (r() < 0.5) constraints.push({ id: 'fix0', enabled: true, constraint: { kind: 'fixed', point: { entity: 'p0', point: 'self' } } });
  const fixed: Set<string> = new Set<string>(constraints.filter((k) => k.constraint.kind === 'fixed').map((k) => k.constraint.point.entity as string));
  const dist = (i: number, j: number) => Math.hypot(pts[i]!.x - pts[j]!.x, pts[i]!.y - pts[j]!.y);
  return { entities, constraints, fixed, dist, edges: [...edges].map((e) => e.split(',').map(Number) as [number, number]), r };
}
