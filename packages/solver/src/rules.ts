// Exact conflict rules (ADR-009). A sketch is reported as conflicting only when one of these rules proves that no valid
// solution exists. A valid solution is one where every line has a length above MIN_SIZE and every curve a radius above it.
// The rules use only enabled constraints, no numerical search, and tolerances far above rounding. Each rule returns a
// witness: a set of constraints that is contradictory on its own. The witness is then reduced by deletion, so the named
// set is minimal for the rule that proved it.
//
// Rules, in the order they run:
//   size       two different values for one length or radius, joined through equal constraints.
//   direction  directions of lines (mod pi): parallel, perpendicular, angle, horizontal, vertical.
//   direction2 angles alone (mod 2 pi). Angles are directed, so this catches angles that differ by pi.
//   offset     horizontal and vertical offsets between points, from coincident, horizontal, vertical, fixed,
//              horizontal and vertical distances, and the lengths of horizontal and vertical lines (whose sign is
//              unknown and is enumerated). A distance must not be shorter than the offsets it spans.
//   triangle   every distance is at most the shortest path through the other distances (the triangle inequality).

import { mentionsOrigin } from './model';
import { SKETCH_ORIGIN_ID, type ConstraintKind, type Id, type PointSel, type SketchConstraint, type SketchEntity, type SketchInput } from './types';

export type ProofRule = 'size' | 'direction' | 'direction2' | 'offset' | 'triangle';

export interface Proof {
  readonly rule: ProofRule;
  /** Constraint ids of the minimal contradictory set, in sketch order. */
  readonly ids: readonly Id[];
  /** Plain-language explanation for a user. */
  readonly reason: string;
}

/** Angles in radians. Far above the rounding in any angle the sketch can hold. */
const ANG_TOL = 1e-7;
/** Relative length tolerance: a difference larger than this times max(1, value) is a contradiction. */
const LEN_TOL = 1e-7;
/** Ambiguous (sign-unknown) offsets are enumerated only up to this many; beyond it those edges are ignored (sound). */
const AMBIGUOUS_LIMIT = 10;
const PI = Math.PI;

interface Witness {
  readonly ids: ReadonlySet<Id>;
  readonly reason: string;
}
type Check = (cs: readonly SketchConstraint[]) => Witness | null;

interface Ctx {
  readonly ents: ReadonlyMap<Id, SketchEntity>;
}

/** The first contradictory rule in order, with its minimal witness. Null when no rule proves a conflict. */
export function findProof(sketch: SketchInput): Proof | null {
  const ents = new Map<Id, SketchEntity>(sketch.entities.map((e) => [e.id, e] as const));
  const enabled = sketch.constraints.filter((c) => c.enabled);
  // The origin is a point at (0, 0) for the rules, as it is for the solver, when an enabled constraint uses it.
  if (enabled.some((c) => mentionsOrigin(c.constraint))) ents.set(SKETCH_ORIGIN_ID, { id: SKETCH_ORIGIN_ID, kind: 'point', x: 0, y: 0 });
  const ctx: Ctx = { ents };
  const rules: [ProofRule, Check][] = [
    ['size', (cs) => checkSizes(ctx, cs)],
    ['direction', (cs) => checkDirections(ctx, cs, 'pi')],
    ['direction2', (cs) => checkDirections(ctx, cs, 'twopi')],
    ['offset', (cs) => checkOffsets(ctx, cs)],
    ['triangle', (cs) => checkTriangle(ctx, cs)],
  ];
  for (const [rule, check] of rules) {
    const first = check(enabled);
    if (!first) continue;
    const named = minimise(check, enabled, first);
    // Guard: the named set must prove the conflict when the rule is run on it alone. A proof that does not hold on its
    // own set is not reported (round 4 review: a witness named constraints that a rerun on them could not reproduce).
    const again = check(named.set);
    if (!again) continue;
    return { rule, ids: named.set.map((c) => c.id), reason: again.reason };
  }
  return null;
}

/**
 * Deletion filter. Returns a set that the rule proves on its own, with no single constraint removable: every set the
 * rule was run on that reported a conflict is kept whole, never reduced to the witness's ids (which are only the
 * constraints the argument named, not every constraint it read).
 */
function minimise(check: Check, cs: readonly SketchConstraint[], first: Witness): { set: SketchConstraint[]; reason: string } {
  // Start from the witness's constraints when they prove on their own (the usual case, and cheap); otherwise from all.
  const named = cs.filter((c) => first.ids.has(c.id));
  let set: SketchConstraint[] = cs.slice();
  let reason = first.reason;
  const small = check(named);
  if (small) { set = named; reason = small.reason; }
  let improved = true;
  while (improved) {
    improved = false;
    for (let i = 0; i < set.length; i++) {
      const trial = set.filter((_, j) => j !== i);
      const w2 = check(trial);
      if (w2) {
        set = trial;
        reason = w2.reason;
        improved = true;
        break;
      }
    }
  }
  return { set, reason };
}

// ---------------------------------------------------------------------------------------------------------------------
// Entity helpers

/** The point an entity selector refers to, or null when it has none (for example a line's own midpoint). */
function pointOf(ctx: Ctx, sel: PointSel): Id | null {
  const e = ctx.ents.get(sel.entity);
  if (!e) return null;
  switch (e.kind) {
    case 'point': return sel.point === 'self' ? e.id : null;
    case 'line': return sel.point === 'start' ? e.start : sel.point === 'end' ? e.end : null;
    case 'circle': return sel.point === 'center' ? e.center : null;
    case 'arc':
      if (sel.point === 'center') return e.center;
      if (sel.point === 'start') return e.start;
      if (sel.point === 'end') return e.end;
      return null;
    default: return null;
  }
}

function pointXY(ctx: Ctx, id: Id): { x: number; y: number } | null {
  const e = ctx.ents.get(id);
  return e && e.kind === 'point' ? { x: e.x, y: e.y } : null;
}

/** The two end points of a line, when they are distinct. */
function lineEnds(ctx: Ctx, id: Id): [Id, Id] | null {
  const e = ctx.ents.get(id);
  if (!e || e.kind !== 'line' || e.start === e.end) return null;
  return [e.start, e.end];
}

function curveOf(ctx: Ctx, id: Id): boolean {
  const e = ctx.ents.get(id);
  return !!e && (e.kind === 'circle' || e.kind === 'arc');
}

function pairKey(a: Id, b: Id): string {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

/** A point-to-point distance constraint, resolved to its two points. Null for other distance forms. */
function pointDistance(ctx: Ctx, c: SketchConstraint): { a: Id; b: Id; value: number } | null {
  const k = c.constraint;
  if (k.kind !== 'distance' || typeof k.a === 'string' || 'line' in k) return null;
  const a = pointOf(ctx, k.a), b = pointOf(ctx, (k as { b: PointSel }).b);
  if (!a || !b || a === b || !(k.value > 0)) return null;
  return { a, b, value: k.value };
}

/** Point pair of a horizontal or vertical constraint (its line's ends, or the two points given). */
function axisPair(ctx: Ctx, k: ConstraintKind): [Id, Id] | null {
  if (k.kind !== 'horizontal' && k.kind !== 'vertical') return null;
  if ('line' in k) return lineEnds(ctx, k.line);
  const a = pointOf(ctx, k.a), b = pointOf(ctx, k.b);
  return a && b && a !== b ? [a, b] : null;
}

function tolFor(...vals: number[]): number {
  return LEN_TOL * Math.max(1, ...vals.map((v) => Math.abs(v)));
}

// ---------------------------------------------------------------------------------------------------------------------
// Size rule

interface SizeNode {
  readonly kind: 'length' | 'radius';
  readonly label: string;
  readonly values: { cid: Id; v: number }[];
}

function checkSizes(ctx: Ctx, cs: readonly SketchConstraint[]): Witness | null {
  const nodes: SizeNode[] = [];
  const index = new Map<string, number>();
  const adj: { to: number; cid: Id }[][] = [];
  const node = (key: string, kind: SizeNode['kind'], label: string): number => {
    let i = index.get(key);
    if (i === undefined) {
      i = nodes.length;
      index.set(key, i);
      nodes.push({ kind, label, values: [] });
      adj.push([]);
    }
    return i;
  };
  const segment = (a: Id, b: Id): number => node(`seg:${pairKey(a, b)}`, 'length', `${a} to ${b}`);
  for (const c of cs) {
    const k = c.constraint;
    const pd = pointDistance(ctx, c);
    if (pd) {
      nodes[segment(pd.a, pd.b)]!.values.push({ cid: c.id, v: pd.value });
    } else if (k.kind === 'distance' && 'line' in k && pointOf(ctx, k.a) && lineEnds(ctx, k.line)) {
      // The distance from a point to a line is one number: two values for the same point and line cannot both hold.
      const p = pointOf(ctx, k.a)!;
      nodes[node(`pl:${p}|${k.line}`, 'length', `${p} to line ${k.line}`)]!.values.push({ cid: c.id, v: k.value });
    } else if (k.kind === 'distance' && typeof k.a === 'string' && 'b' in k && typeof k.b === 'string' && lineEnds(ctx, k.a) && lineEnds(ctx, k.b)) {
      // A line-to-line distance is the distance from the start of the second line to the first (as the solver lowers it).
      const p = lineEnds(ctx, k.b)![0];
      nodes[node(`pl:${p}|${k.a}`, 'length', `${p} to line ${k.a}`)]!.values.push({ cid: c.id, v: k.value });
    } else if (k.kind === 'radius' && curveOf(ctx, k.entity) && k.value > 0) {
      nodes[node(`rad:${k.entity}`, 'radius', k.entity)]!.values.push({ cid: c.id, v: k.value });
    } else if (k.kind === 'diameter' && curveOf(ctx, k.entity) && k.value > 0) {
      nodes[node(`rad:${k.entity}`, 'radius', k.entity)]!.values.push({ cid: c.id, v: k.value / 2 });
    } else if (k.kind === 'equal') {
      const ea = ctx.ents.get(k.a), eb = ctx.ents.get(k.b);
      if (ea?.kind === 'line' && eb?.kind === 'line') {
        const la = lineEnds(ctx, k.a), lb = lineEnds(ctx, k.b);
        if (la && lb) link(segment(la[0], la[1]), segment(lb[0], lb[1]), c.id);
      } else if (curveOf(ctx, k.a) && curveOf(ctx, k.b)) {
        link(node(`rad:${k.a}`, 'radius', k.a), node(`rad:${k.b}`, 'radius', k.b), c.id);
      }
    }
  }
  function link(i: number, j: number, cid: Id): void {
    if (i === j) return;
    adj[i]!.push({ to: j, cid });
    adj[j]!.push({ to: i, cid });
  }
  // For every pair of values in one component, the path of equal constraints between their nodes is the witness.
  for (let n1 = 0; n1 < nodes.length; n1++) {
    const parent = new Map<number, { from: number; cid: Id }>([[n1, { from: -1, cid: '' }]]);
    const queue = [n1];
    for (let q = 0; q < queue.length; q++) {
      const at = queue[q]!;
      for (const e of adj[at]!) {
        if (!parent.has(e.to)) {
          parent.set(e.to, { from: at, cid: e.cid });
          queue.push(e.to);
        }
      }
    }
    for (const n2 of queue) {
      for (const v1 of nodes[n1]!.values) {
        for (const v2 of nodes[n2]!.values) {
          if (v1.cid === v2.cid) continue;
          if (Math.abs(v1.v - v2.v) <= tolFor(v1.v, v2.v)) continue;
          const ids = new Set<Id>([v1.cid, v2.cid]);
          for (let at = n2; at !== n1; at = parent.get(at)!.from) ids.add(parent.get(at)!.cid);
          const what = nodes[n1]!.kind === 'radius' ? `radius of ${nodes[n1]!.label}` : `length of ${nodes[n1]!.label}`;
          const reason = `'${v1.cid}' gives ${v1.v} mm and '${v2.cid}' gives ${v2.v} mm for the ${what}${n2 !== n1 ? ` (the two are equal through the constraints between them)` : ''}. One size cannot have both values.`;
          return { ids, reason };
        }
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Potentials: relations x[to] - x[from] = c (mod m), checked over a graph by a spanning tree.

interface Rel {
  readonly from: number;
  readonly to: number;
  readonly c: number;
  readonly cid: Id;
}

interface Potentials {
  readonly pot: Float64Array;
  readonly parentRel: Int32Array; // index of the relation on the tree edge to the parent, or -1 at a root
  readonly parentNode: Int32Array;
  readonly root: Int32Array;
}

function spanningPotentials(n: number, rels: readonly Rel[], m: number | null): Potentials {
  const adj: { to: number; d: number; rel: number }[][] = Array.from({ length: n }, () => []);
  rels.forEach((r, i) => {
    adj[r.from]!.push({ to: r.to, d: r.c, rel: i });
    adj[r.to]!.push({ to: r.from, d: -r.c, rel: i });
  });
  const pot = new Float64Array(n);
  const parentRel = new Int32Array(n).fill(-1);
  const parentNode = new Int32Array(n).fill(-1);
  const root = new Int32Array(n);
  const seen = new Uint8Array(n);
  void m;
  for (let s = 0; s < n; s++) {
    if (seen[s]) continue;
    seen[s] = 1;
    root[s] = s;
    const queue = [s];
    for (let q = 0; q < queue.length; q++) {
      const at = queue[q]!;
      for (const e of adj[at]!) {
        if (seen[e.to]) continue;
        seen[e.to] = 1;
        pot[e.to] = pot[at]! + e.d;
        parentRel[e.to] = e.rel;
        parentNode[e.to] = at;
        root[e.to] = s;
        queue.push(e.to);
      }
    }
  }
  return { pot, parentRel, parentNode, root };
}

/** Relations on the tree path from a node up to its root, as constraint ids. */
function pathIds(p: Potentials, rels: readonly { cid: Id }[], node: number, into: Set<Id>): void {
  for (let at = node; p.parentRel[at]! >= 0; at = p.parentNode[at]!) into.add(rels[p.parentRel[at]!]!.cid);
}

// ---------------------------------------------------------------------------------------------------------------------
// Direction rule

interface DirRel {
  readonly from: string;
  readonly to: string;
  readonly c: number;
  readonly cid: Id;
}

function checkDirections(ctx: Ctx, cs: readonly SketchConstraint[], pass: 'pi' | 'twopi'): Witness | null {
  const mod = pass === 'pi' ? PI : 2 * PI;
  const rels: DirRel[] = [];
  const REF = 'R';
  // A line's direction is its key direction (smaller end id to larger) plus pi when it runs the other way.
  const lineNode = (id: Id): { key: string; rev: number } | null => {
    const ends = lineEnds(ctx, id);
    if (!ends) return null;
    return { key: pairKey(ends[0], ends[1]), rev: ends[0] < ends[1] ? 0 : 1 };
  };
  const pairNode = (a: Id, b: Id): string | null => (a === b ? null : pairKey(a, b));
  for (const c of cs) {
    const k = c.constraint;
    if (pass === 'twopi') {
      if (k.kind !== 'angle') continue;
      const na = lineNode(k.a), nb = lineNode(k.b);
      if (na && nb) rels.push({ from: na.key, to: nb.key, c: k.value - PI * (nb.rev - na.rev), cid: c.id });
      continue;
    }
    if (k.kind === 'parallel' || k.kind === 'perpendicular') {
      const na = lineNode(k.a), nb = lineNode(k.b);
      if (na && nb) rels.push({ from: na.key, to: nb.key, c: k.kind === 'perpendicular' ? PI / 2 : 0, cid: c.id });
    } else if (k.kind === 'angle') {
      const na = lineNode(k.a), nb = lineNode(k.b);
      if (na && nb) rels.push({ from: na.key, to: nb.key, c: k.value, cid: c.id });
    } else if (k.kind === 'distance' && typeof (k as { a: unknown }).a === 'string' && typeof (k as { b?: unknown }).b === 'string') {
      // A distance between two lines makes them parallel (the solver lowers it so), so it fixes their direction.
      const lk = k as { readonly a: Id; readonly b: Id };
      const na = lineNode(lk.a), nb = lineNode(lk.b);
      if (na && nb) rels.push({ from: na.key, to: nb.key, c: 0, cid: c.id });
    } else if (k.kind === 'horizontal' || k.kind === 'vertical') {
      const pair = axisPair(ctx, k);
      if (!pair) continue;
      const key = pairNode(pair[0], pair[1]);
      if (key) rels.push({ from: REF, to: key, c: k.kind === 'vertical' ? PI / 2 : 0, cid: c.id });
    }
  }
  if (rels.length < 2) return null;
  // Index the nodes, then check every relation against the spanning tree.
  const index = new Map<string, number>();
  const names: string[] = [];
  const idx = (s: string) => {
    let i = index.get(s);
    if (i === undefined) {
      i = names.length;
      index.set(s, i);
      names.push(s);
    }
    return i;
  };
  const numRels = rels.map((r) => ({ from: idx(r.from), to: idx(r.to), c: r.c, cid: r.cid }));
  const p = spanningPotentials(names.length, numRels, mod);
  const bad: { i: number; depth: number }[] = [];
  numRels.forEach((r, i) => {
    const res = p.pot[r.to]! - p.pot[r.from]! - r.c;
    const wrapped = res - mod * Math.round(res / mod);
    if (Math.abs(wrapped) > ANG_TOL) {
      let depth = 0;
      for (let at = r.from; p.parentRel[at]! >= 0; at = p.parentNode[at]!) depth++;
      for (let at = r.to; p.parentRel[at]! >= 0; at = p.parentNode[at]!) depth++;
      bad.push({ i, depth });
    }
  });
  if (bad.length === 0) return null;
  bad.sort((a, b) => a.depth - b.depth);
  const r = numRels[bad[0]!.i]!;
  const ids = new Set<Id>([r.cid]);
  pathIds(p, numRels, r.from, ids);
  pathIds(p, numRels, r.to, ids);
  const what = pass === 'pi' ? 'parallel, perpendicular, horizontal, vertical, angle and distance-between-lines constraints' : 'angle constraints';
  const reason = `${what} fix the directions of the lines around a loop, and the turns around the loop do not add up. The directions cannot all hold together.`;
  return { ids, reason };
}

// ---------------------------------------------------------------------------------------------------------------------
// Offset rule

function checkOffsets(ctx: Ctx, cs: readonly SketchConstraint[]): Witness | null {
  const index = new Map<Id, number>();
  const names: Id[] = [];
  const nodeOf = (id: Id): number => {
    let i = index.get(id);
    if (i === undefined) {
      i = names.length;
      index.set(id, i);
      names.push(id);
    }
    return i;
  };
  nodeOf('\u0000origin');
  const dists = new Map<string, { cid: Id; v: number }[]>();
  const distances: { a: number; b: number; value: number; cid: Id; ia: Id; ib: Id }[] = [];
  for (const c of cs) {
    const pd = pointDistance(ctx, c);
    if (pd) {
      const key = pairKey(pd.a, pd.b);
      if (!dists.has(key)) dists.set(key, []);
      dists.get(key)!.push({ cid: c.id, v: pd.value });
      distances.push({ a: nodeOf(pd.a), b: nodeOf(pd.b), value: pd.value, cid: c.id, ia: pd.a, ib: pd.b });
    }
  }
  const exX: { a: number; b: number; d: number; cids: Id[] }[] = [];
  const exY: typeof exX = [];
  const ambX: { a: number; b: number; L: number; cids: Id[] }[] = [];
  const ambY: typeof ambX = [];
  const exact = (list: typeof exX, a: Id, b: Id, d: number, cid: Id) => list.push({ a: nodeOf(a), b: nodeOf(b), d, cids: [cid] });
  const ambiguous = (list: typeof ambX, a: Id, b: Id, cid: Id) => {
    for (const dv of dists.get(pairKey(a, b)) ?? []) {
      list.push({ a: nodeOf(a), b: nodeOf(b), L: dv.v, cids: [cid, dv.cid] });
    }
  };
  for (const c of cs) {
    const k = c.constraint;
    if (k.kind === 'coincident' && !('curve' in k)) {
      const a = pointOf(ctx, k.a), b = pointOf(ctx, k.b);
      if (a && b && a !== b) {
        exact(exX, a, b, 0, c.id);
        exact(exY, a, b, 0, c.id);
      }
    } else if (k.kind === 'concentric') {
      const ca = ctx.ents.get(k.a), cb = ctx.ents.get(k.b);
      const a = ca && 'center' in ca ? ca.center : null, b = cb && 'center' in cb ? cb.center : null;
      if (a && b && a !== b) {
        exact(exX, a, b, 0, c.id);
        exact(exY, a, b, 0, c.id);
      }
    } else if (k.kind === 'horizontal') {
      const pair = axisPair(ctx, k);
      if (pair) {
        exact(exY, pair[0], pair[1], 0, c.id);
        ambiguous(ambX, pair[0], pair[1], c.id);
      }
    } else if (k.kind === 'vertical') {
      const pair = axisPair(ctx, k);
      if (pair) {
        exact(exX, pair[0], pair[1], 0, c.id);
        ambiguous(ambY, pair[0], pair[1], c.id);
      }
    } else if (k.kind === 'fixed') {
      const p = pointOf(ctx, k.point);
      const xy = p ? pointXY(ctx, p) : null;
      if (p && xy) {
        exact(exX, '\u0000origin', p, xy.x, c.id);
        exact(exY, '\u0000origin', p, xy.y, c.id);
      }
    } else if (k.kind === 'horizontalDistance' || k.kind === 'verticalDistance') {
      const a = pointOf(ctx, k.a), b = pointOf(ctx, k.b);
      if (a && b && a !== b) {
        if (k.kind === 'horizontalDistance') exact(exX, a, b, k.value, c.id);
        else exact(exY, a, b, k.value, c.id);
      }
    }
  }
  // Each sign-unknown edge is enumerated. With too many, the ambiguous edges are dropped, which only loses proofs.
  const amb = ambX.length + ambY.length <= AMBIGUOUS_LIMIT ? [...ambX.map((e) => ({ ...e, axis: 'x' as const })), ...ambY.map((e) => ({ ...e, axis: 'y' as const }))] : [];
  const k = amb.length;
  const n = names.length;
  const union = new Set<Id>();
  for (let s = 0; s < 1 << k; s++) {
    const found = offsetViolations(n, exX, exY, amb, s, distances);
    if (found === null) return null; // this sign choice is consistent: no proof
    for (const id of found) union.add(id);
  }
  if (union.size === 0) return null;
  const reason = 'the horizontal and vertical offsets between points cannot all hold together: a distance is shorter than the offset it has to span, or a loop of offsets does not close.';
  return { ids: union, reason };
}

/** Relations of one axis for one sign choice, with the constraint ids that each relation came from. */
interface AxisRels {
  readonly rels: Rel[];
  readonly cids: Id[][];
}

/** For one sign choice: the constraint ids of a violation, or null when this choice is consistent. */
function offsetViolations(
  n: number,
  exX: { a: number; b: number; d: number; cids: Id[] }[],
  exY: { a: number; b: number; d: number; cids: Id[] }[],
  amb: { a: number; b: number; L: number; cids: Id[]; axis: 'x' | 'y' }[],
  s: number,
  distances: { a: number; b: number; value: number; cid: Id }[],
): Id[] | null {
  const ids = new Set<Id>();
  const build = (axis: 'x' | 'y', base: typeof exX): AxisRels => {
    const rels: Rel[] = [];
    const cids: Id[][] = [];
    for (const e of base) {
      rels.push({ from: e.a, to: e.b, c: e.d, cid: e.cids[0]! });
      cids.push(e.cids);
    }
    amb.forEach((e, j) => {
      if (e.axis !== axis) return;
      const sign = ((s >> j) & 1) === 1 ? 1 : -1;
      rels.push({ from: e.a, to: e.b, c: sign * e.L, cid: e.cids[0]! });
      cids.push(e.cids);
    });
    return { rels, cids };
  };
  const X = build('x', exX), Y = build('y', exY);
  const px = spanningPotentials(n, X.rels, null);
  const py = spanningPotentials(n, Y.rels, null);
  // Each axis must satisfy all of its relations. A relation that fails closes a loop whose offsets do not add up.
  const axisBad = (p: Potentials, r: AxisRels): boolean => {
    let hit = false;
    r.rels.forEach((rel, i) => {
      if (Math.abs(p.pot[rel.to]! - p.pot[rel.from]! - rel.c) <= tolFor(rel.c)) return;
      hit = true;
      for (const id of r.cids[i]!) ids.add(id);
      pathIds2(p, r, rel.from, ids);
      pathIds2(p, r, rel.to, ids);
    });
    return hit;
  };
  if (axisBad(px, X) || axisBad(py, Y)) return [...ids];
  // Distances: an offset cannot exceed its distance, and when both offsets are known the length must match.
  let violated = false;
  for (const d of distances) {
    const cx = px.root[d.a] === px.root[d.b];
    const cy = py.root[d.a] === py.root[d.b];
    const dx = cx ? px.pot[d.b]! - px.pot[d.a]! : NaN;
    const dy = cy ? py.pot[d.b]! - py.pot[d.a]! : NaN;
    const tol = tolFor(d.value);
    const bad =
      (cx && Math.abs(dx) > d.value + tol) ||
      (cy && Math.abs(dy) > d.value + tol) ||
      (cx && cy && Math.abs(Math.hypot(dx, dy) - d.value) > tol);
    if (!bad) continue;
    violated = true;
    ids.add(d.cid);
    if (cx) { pathIds2(px, X, d.a, ids); pathIds2(px, X, d.b, ids); }
    if (cy) { pathIds2(py, Y, d.a, ids); pathIds2(py, Y, d.b, ids); }
  }
  return violated ? [...ids] : null;
}

function pathIds2(p: Potentials, r: AxisRels, node: number, into: Set<Id>): void {
  for (let at = node; p.parentRel[at]! >= 0; at = p.parentNode[at]!) {
    for (const id of r.cids[p.parentRel[at]!]!) into.add(id);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Triangle rule

function checkTriangle(ctx: Ctx, cs: readonly SketchConstraint[]): Witness | null {
  const index = new Map<Id, number>();
  const names: Id[] = [];
  const nodeOf = (id: Id): number => {
    let i = index.get(id);
    if (i === undefined) {
      i = names.length;
      index.set(id, i);
      names.push(id);
    }
    return i;
  };
  const edges: { a: number; b: number; value: number; cid: Id }[] = [];
  for (const c of cs) {
    const pd = pointDistance(ctx, c);
    if (pd) edges.push({ a: nodeOf(pd.a), b: nodeOf(pd.b), value: pd.value, cid: c.id });
  }
  if (edges.length < 2) return null;
  const n = names.length;
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i]!;
    const sp = shortestOther(n, names, edges, i, e.a, e.b);
    if (sp === null) continue;
    if (e.value <= sp.dist + tolFor(e.value)) continue;
    const ids = new Set<Id>([e.cid, ...sp.cids]);
    const reason = `the distance '${e.cid}' (${e.value} mm) is longer than the other distances can reach between its ends (${sp.dist} mm by the path ${sp.route.join(' - ')}). No triangle of distances can close.`;
    return { ids, reason: reason.replace(/^the/, 'The') };
  }
  return null;
}

/** Dijkstra from a to b over every edge except edge `skip`. Null when unreachable. */
function shortestOther(
  n: number,
  names: readonly Id[],
  edges: readonly { a: number; b: number; value: number; cid: Id }[],
  skip: number,
  a: number,
  b: number,
): { dist: number; cids: Id[]; route: string[] } | null {
  const adj: { to: number; w: number; cid: Id; names: [number, number] }[][] = Array.from({ length: n }, () => []);
  edges.forEach((e, i) => {
    if (i === skip) return;
    adj[e.a]!.push({ to: e.b, w: e.value, cid: e.cid, names: [e.a, e.b] });
    adj[e.b]!.push({ to: e.a, w: e.value, cid: e.cid, names: [e.b, e.a] });
  });
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const prevCid: Id[] = new Array(n).fill('');
  dist[a] = 0;
  // A simple binary heap of [distance, node].
  const heap: [number, number][] = [[0, a]];
  const push = (d: number, v: number) => {
    heap.push([d, v]);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p]![0] <= heap[i]![0]) break;
      [heap[p], heap[i]] = [heap[i]!, heap[p]!];
      i = p;
    }
  };
  const pop = (): [number, number] | undefined => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length > 0 && last) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < heap.length && heap[l]![0] < heap[m]![0]) m = l;
        if (r < heap.length && heap[r]![0] < heap[m]![0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i]!, heap[m]!];
        i = m;
      }
    }
    return top;
  };
  while (heap.length > 0) {
    const [d, v] = pop()!;
    if (d > dist[v]!) continue;
    if (v === b) break;
    for (const e of adj[v]!) {
      const nd = d + e.w;
      if (nd < dist[e.to]!) {
        dist[e.to] = nd;
        prev[e.to] = v;
        prevCid[e.to] = e.cid;
        push(nd, e.to);
      }
    }
  }
  if (!Number.isFinite(dist[b]!)) return null;
  const cids: Id[] = [];
  const route: string[] = [names[b]!];
  for (let at = b; at !== a; at = prev[at]!) {
    cids.push(prevCid[at]!);
    route.unshift(names[prev[at]!]!);
  }
  return { dist: dist[b]!, cids, route };
}
