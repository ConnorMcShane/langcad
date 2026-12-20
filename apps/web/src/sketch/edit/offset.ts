/**
 * Offset (ADR-013). One pick is a line, or a closed chain of lines and arcs. The copy lies on the side the pointer is on
 * (for a closed chain: inside when the pointer is inside it, outside otherwise), at the typed distance. The copies are
 * new sketch entities, and one `offset` relation holds the pairs (original, copy, side) and the one distance.
 *
 * Hand geometry used here:
 *   a line copy is the original moved by d along its interior normal;
 *   an arc copy keeps the centre, and its radius changes by d times how much the interior normal points along the radius:
 *     R' = R + s * d * (n . rho), where s = +1 inward, -1 outward, and rho is the unit radius at the arc's middle;
 *   a joint of two copies is where their copy curves meet, the intersection nearest the original joint;
 *   a copy is refused when a line turns round or an arc's radius or sweep changes sign: the largest distance that works
 *   is found by bisection and reported in words.
 * The copies' joints are shared points, and an arc copy is tangent to one of its copy lines (ordinary relations). The
 * solver's relations for the offset itself are expanded from the `offset` constraint in packages/document.
 */
import type { IdSource, SketchConstraint, SketchEdit, SketchEntity, Id } from '../model/types';
import type { ResolvedSketch } from '../geometry/resolve';
import type { ArcCurve, Curve, LineCurve } from '../geometry/curves';
import { ccwSweep, type Vec2 } from '../geometry/vec2';

export interface OffsetPlan {
  readonly edit: SketchEdit;
  /** The copies, for the preview: one curve per copy line or arc. */
  readonly curves: readonly Curve[];
}

export interface OffsetInput {
  readonly sketch: ResolvedSketch;
  readonly entities: readonly SketchEntity[];
  readonly constraints: readonly SketchConstraint[];
  /** A line, copied edge, arc or circle picked. A closed chain is offset as a whole. */
  readonly pick: Id;
  /** The pointer, which chooses the side. */
  readonly pointer: Vec2;
  /** The distance as typed (a name or a formula) and its value in mm. */
  readonly expr: string;
  readonly mm: number;
  readonly ids: IdSource;
}

const EPS = 1e-7;

type Piece = {
  readonly id: Id;
  readonly kind: 'line' | 'arc';
  /** The entity's own start and end, as point ids. */
  readonly s: Id;
  readonly e: Id;
  readonly centre: Id | null;
};

/** One piece in traversal order. `reversed` means the traversal goes from the entity's end to its start. */
type Item = { readonly piece: Piece; readonly reversed: boolean };

// ---- small vector helpers -------------------------------------------------------------------------------------------

const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
const len = (a: Vec2): number => Math.hypot(a.x, a.y);
const unitOf = (a: Vec2): Vec2 => {
  const l = len(a);
  return l < EPS ? { x: 0, y: 0 } : { x: a.x / l, y: a.y / l };
};
/** The left normal of a direction: 90 degrees counter-clockwise. */
const left = (u: Vec2): Vec2 => ({ x: -u.y, y: u.x });

// ---- the pieces of the sketch --------------------------------------------------------------------------------------

/** Union-find over point ids, joined by coincident relations. */
class Joins {
  private readonly parent = new Map<Id, Id>();
  find(x: Id): Id {
    let r = x;
    if (!this.parent.has(r)) this.parent.set(r, r);
    while (this.parent.get(r) !== r) r = this.parent.get(r)!;
    return r;
  }
  union(a: Id, b: Id): void {
    this.parent.set(this.find(a), this.find(b));
  }
}

function pointIdOf(entities: ReadonlyMap<Id, SketchEntity>, sel: { entity: Id; point: string }): Id | null {
  const e = entities.get(sel.entity);
  if (!e) return null;
  if (e.kind === 'point') return e.id;
  if (e.kind === 'line' || e.kind === 'projectedEdge') return sel.point === 'start' ? e.start : e.end;
  if (e.kind === 'arc') return sel.point === 'center' ? e.center : sel.point === 'start' ? e.start : e.end;
  if (e.kind === 'circle') return e.center;
  return null;
}

// ---- geometry of the copies ----------------------------------------------------------------------------------------

/** An infinite copy curve: a line through p with unit direction u, or a circle about c with radius r. */
type Infinite = { readonly kind: 'line'; readonly p: Vec2; readonly u: Vec2 } | { readonly kind: 'circle'; readonly c: Vec2; readonly r: number };

/** The points where two infinite curves meet. */
function meet(a: Infinite, b: Infinite): Vec2[] {
  if (a.kind === 'line' && b.kind === 'line') {
    const cross = a.u.x * b.u.y - a.u.y * b.u.x;
    if (Math.abs(cross) < EPS) return [];
    const t = ((b.p.x - a.p.x) * b.u.y - (b.p.y - a.p.y) * b.u.x) / cross;
    return [add(a.p, mul(a.u, t))];
  }
  if (a.kind === 'circle' && b.kind === 'circle') {
    const d = len(sub(b.c, a.c));
    if (d < EPS || d > a.r + b.r + EPS || d < Math.abs(a.r - b.r) - EPS) return [];
    const x = (d * d + a.r * a.r - b.r * b.r) / (2 * d);
    const h = Math.sqrt(Math.max(0, a.r * a.r - x * x));
    const u = mul(sub(b.c, a.c), 1 / d);
    const m = add(a.c, mul(u, x));
    const perp = left(u);
    return [add(m, mul(perp, h)), add(m, mul(perp, -h))];
  }
  const line = (a.kind === 'line' ? a : b) as Extract<Infinite, { kind: 'line' }>;
  const circle = (a.kind === 'circle' ? a : b) as Extract<Infinite, { kind: 'circle' }>;
  const f = sub(line.p, circle.c);
  const bq = 2 * dot(f, line.u);
  const cq = dot(f, f) - circle.r * circle.r;
  const disc = bq * bq - 4 * cq;
  if (disc < -EPS) return [];
  const sq = Math.sqrt(Math.max(0, disc));
  return [add(line.p, mul(line.u, (-bq - sq) / 2)), add(line.p, mul(line.u, (-bq + sq) / 2))];
}

/** The unit radius of an arc at its middle, in the traversal sense: the tangent there, and the radial direction. */
function middleOf(arc: { c: Vec2; s: Vec2; e: Vec2 }): { rho: Vec2; a0: number; sweep: number; r: number } {
  const a0 = Math.atan2(arc.s.y - arc.c.y, arc.s.x - arc.c.x);
  const sweep = ccwSweep(a0, Math.atan2(arc.e.y - arc.c.y, arc.e.x - arc.c.x));
  const mid = a0 + sweep / 2;
  return { rho: { x: Math.cos(mid), y: Math.sin(mid) }, a0, sweep, r: len(sub(arc.s, arc.c)) };
}

type Copy =
  | { readonly kind: 'line'; readonly a: Vec2; readonly b: Vec2 }
  | { readonly kind: 'arc'; readonly c: Vec2; readonly r: number; readonly a0: number; readonly sweep: number };

interface Frame {
  /** The original positions of the joints, by group. */
  readonly groupAt: (id: Id) => Id;
  readonly pos: (id: Id) => Vec2;
}

/**
 * The copies of a closed chain at signed offset `d` (negative for the other side), or the reason they fail. `nInt` is +1
 * when the chain is counter-clockwise (its interior is on the left of the traversal) and -1 otherwise.
 */
function closedCopies(items: readonly Item[], frame: Frame, d: number, nInt: number, inward: number): { ok: true; copies: Copy[]; vertex: Map<Id, Vec2> } | { ok: false } {
  const curves: Infinite[] = [];
  for (const it of items) {
    const { piece } = it;
    const sa = frame.pos(it.reversed ? piece.e : piece.s);
    if (piece.kind === 'line') {
      const sb = frame.pos(it.reversed ? piece.s : piece.e);
      const u = unitOf(sub(sb, sa));
      curves.push({ kind: 'line', p: add(sa, mul(left(u), inward * nInt * d)), u });
    } else {
      const c = frame.pos(piece.centre!);
      const m = middleOf({ c, s: frame.pos(piece.s), e: frame.pos(piece.e) });
      // The traversal tangent at the middle, and how far the interior normal turns along the radius.
      const tau = mul(left(m.rho), it.reversed ? -1 : 1);
      const q = nInt * dot(left(tau), m.rho);
      const r = m.r + inward * d * q;
      curves.push({ kind: 'circle', c, r });
    }
  }
  // The joint after item i is the start of item i+1: the copy vertex is the intersection nearest the original joint.
  const vertex = new Map<Id, Vec2>();
  for (let i = 0; i < items.length; i++) {
    const a = curves[i]!;
    const b = curves[(i + 1) % items.length]!;
    const joint = items[i]!.reversed ? items[i]!.piece.s : items[i]!.piece.e;
    const g = frame.groupAt(joint);
    const orig = frame.pos(joint);
    const cands = meet(a, b);
    if (cands.length === 0) return { ok: false };
    cands.sort((p, q) => len(sub(p, orig)) - len(sub(q, orig)));
    vertex.set(g, cands[0]!);
  }
  // Each copy, from its vertices, must keep its direction (a line) or its radius and sweep (an arc).
  const copies: Copy[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    const entryJoint = it.reversed ? it.piece.e : it.piece.s;
    const exitJoint = it.reversed ? it.piece.s : it.piece.e;
    const p = vertex.get(frame.groupAt(entryJoint))!;
    const q = vertex.get(frame.groupAt(exitJoint))!;
    if (it.piece.kind === 'line') {
      const origDir = unitOf(sub(frame.pos(it.reversed ? it.piece.s : it.piece.e), frame.pos(it.reversed ? it.piece.e : it.piece.s)));
      if (dot(unitOf(sub(q, p)), origDir) <= EPS) return { ok: false };
      copies.push({ kind: 'line', a: p, b: q });
    } else {
      const c = curves[i] as Extract<Infinite, { kind: 'circle' }>;
      if (c.r <= EPS) return { ok: false };
      // The copy runs counter-clockwise from the vertex at the entity's start to the one at its end, as the original does.
      const ps = vertex.get(frame.groupAt(it.piece.s))!;
      const pe = vertex.get(frame.groupAt(it.piece.e))!;
      const a0 = Math.atan2(ps.y - c.c.y, ps.x - c.c.x);
      const sweep = ccwSweep(a0, Math.atan2(pe.y - c.c.y, pe.x - c.c.x));
      const origSweep = middleOf({ c: frame.pos(it.piece.centre!), s: frame.pos(it.piece.s), e: frame.pos(it.piece.e) }).sweep;
      // Its ends are at the copy's radius, and it turns the same way with the same sweep (concentric arcs keep their angles).
      if (Math.abs(len(sub(ps, c.c)) - c.r) > 1e-6 || Math.abs(len(sub(pe, c.c)) - c.r) > 1e-6) return { ok: false };
      if (Math.abs(sweep - origSweep) > 1e-6) return { ok: false };
      void p;
      void q;
      copies.push({ kind: 'arc', c: c.c, r: c.r, a0, sweep });
    }
  }
  return { ok: true, copies, vertex };
}

/** The signed area of a polygon through the sampled outline; positive when counter-clockwise. */
function signedArea(pts: readonly Vec2[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

function insidePolygon(pts: readonly Vec2[], p: Vec2): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]!;
    const b = pts[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Sample points along the outline in traversal order, for the area and the inside test. */
function outlineOf(items: readonly Item[], frame: Frame): Vec2[] {
  const pts: Vec2[] = [];
  for (const it of items) {
    const { piece } = it;
    const sa = frame.pos(it.reversed ? piece.e : piece.s);
    if (piece.kind === 'line') {
      pts.push(sa);
    } else {
      const c = frame.pos(piece.centre!);
      const m = middleOf({ c, s: frame.pos(piece.s), e: frame.pos(piece.e) });
      const n = 12;
      for (let k = 0; k < n; k++) {
        const t = m.a0 + (m.sweep * k) / n;
        const ang = it.reversed ? m.a0 + m.sweep - (m.sweep * k) / n : t;
        pts.push({ x: c.x + m.r * Math.cos(ang), y: c.y + m.r * Math.sin(ang) });
      }
    }
  }
  return pts;
}

/** The largest distance (in mm, to 0.01) at which the copies of a closed chain still hold, bisected from `hi`. */
function largestValid(test: (d: number) => boolean, hi: number): number {
  let lo = 0;
  let top = hi;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + top) / 2;
    if (test(mid)) lo = mid;
    else top = mid;
  }
  return Math.floor(lo * 100) / 100;
}

// ---- the plan --------------------------------------------------------------------------------------------------------

/** Walks the chain through `pick`: the items in order, and whether the chain closes. */
function chainOf(input: OffsetInput, joins: Joins, pieces: Map<Id, Piece>): { items: Item[]; closed: boolean } | { error: string } {
  const at = new Map<Id, Piece[]>();
  for (const p of pieces.values()) {
    for (const g of [joins.find(p.s), joins.find(p.e)]) {
      const list = at.get(g) ?? [];
      list.push(p);
      at.set(g, list);
    }
  }
  const start = pieces.get(input.pick)!;
  const items: Item[] = [{ piece: start, reversed: false }];
  const seen = new Set<Id>([start.id]);
  let exit = joins.find(start.e);
  const origin = joins.find(start.s);
  for (;;) {
    if (exit === origin) return { items, closed: true };
    const next = (at.get(exit) ?? []).filter((p) => p.id !== items[items.length - 1]!.piece.id);
    if (next.length === 0) break;
    if (next.length > 1 || (at.get(exit) ?? []).length > 2) return { error: 'More than two lines meet at one point of this chain, so it is not a single outline to offset.' };
    const piece = next[0]!;
    if (seen.has(piece.id)) return { error: 'This chain does not close on itself, so it is not one outline to offset.' };
    seen.add(piece.id);
    const reversed = joins.find(piece.s) !== exit;
    items.push({ piece, reversed });
    exit = joins.find(reversed ? piece.s : piece.e);
  }
  // Open: the chain must be the one piece picked, with nothing at its other end either.
  if (items.length === 1 && (at.get(origin) ?? []).length <= 1) return { items, closed: false };
  return { error: 'This chain is open at both ends. Offset one line, or a closed outline.' };
}

/**
 * A circle: its copy has the same centre (a new point at the same place, joined by the concentric relation of the expansion)
 * and radius R - side * distance. Inside when the pointer is inside the circle; the copy is refused if it would vanish.
 */
function planCircle(input: OffsetInput, circle: Extract<SketchEntity, { kind: 'circle' }>): OffsetPlan | { error: string } {
  const c = input.sketch.points.get(circle.center);
  if (!c) return { error: 'The circle has no centre in the sketch.' };
  const R = circle.radius;
  const inside = Math.hypot(input.pointer.x - c.x, input.pointer.y - c.y) < R;
  const side: 1 | -1 = inside ? 1 : -1;
  const r2 = R - side * input.mm;
  if (r2 <= EPS) {
    return { error: `A distance of ${input.mm} mm is too large: the circle inside vanishes at that distance. The largest that works is ${Math.floor((R - 1e-6) * 100) / 100} mm.` };
  }
  const centre = input.ids.next('p');
  const copy = input.ids.next('o');
  const addEntities: SketchEntity[] = [
    { id: centre, kind: 'point', x: c.x, y: c.y },
    { id: copy, kind: 'circle', center: centre, radius: r2 },
  ];
  const addConstraints: SketchConstraint[] = [
    { id: input.ids.next('c'), enabled: true, constraint: { kind: 'offset', pairs: [{ original: circle.id, copy, side }], value: { expr: input.expr } } },
  ];
  const curves: Curve[] = [{ kind: 'circle', c: { x: c.x, y: c.y }, r: r2 }];
  return { edit: { removeIds: [], addEntities, addConstraints, droppedSizes: [] }, curves };
}

/**
 * An open arc (one piece): the copy has the same centre, its radius is R - side * distance, and its ends lie on the same
 * radii as the original's ends, so each end is the distance from the original's end (the expansion ties it).
 */
function planOpenArc(input: OffsetInput, piece: Piece): OffsetPlan | { error: string } {
  const sk = input.sketch;
  const c = sk.points.get(piece.centre!);
  const a = sk.points.get(piece.s);
  const b = sk.points.get(piece.e);
  if (!c || !a || !b) return { error: 'The arc has a point missing from the sketch.' };
  const R = Math.hypot(a.x - c.x, a.y - c.y);
  const inside = Math.hypot(input.pointer.x - c.x, input.pointer.y - c.y) < R;
  const side: 1 | -1 = inside ? 1 : -1;
  const r2 = R - side * input.mm;
  if (r2 <= EPS) {
    return { error: `A distance of ${input.mm} mm is too large: the arc vanishes at that distance. The largest that works is ${Math.floor((R - 1e-6) * 100) / 100} mm.` };
  }
  const scale = r2 / R;
  const at = (p: Vec2): Vec2 => ({ x: c.x + (p.x - c.x) * scale, y: c.y + (p.y - c.y) * scale });
  const s2 = at(a);
  const e2 = at(b);
  const centre = input.ids.next('p');
  const sp = input.ids.next('p');
  const ep = input.ids.next('p');
  const copy = input.ids.next('a');
  const addEntities: SketchEntity[] = [
    { id: centre, kind: 'point', x: c.x, y: c.y },
    { id: sp, kind: 'point', x: s2.x, y: s2.y },
    { id: ep, kind: 'point', x: e2.x, y: e2.y },
    { id: copy, kind: 'arc', center: centre, start: sp, end: ep },
  ];
  const addConstraints: SketchConstraint[] = [
    { id: input.ids.next('c'), enabled: true, constraint: { kind: 'offset', pairs: [{ original: piece.id, copy, side }], value: { expr: input.expr } } },
  ];
  const sweep = ccwSweep(Math.atan2(a.y - c.y, a.x - c.x), Math.atan2(b.y - c.y, b.x - c.x));
  const curves: Curve[] = [{ kind: 'arc', c: { x: c.x, y: c.y }, r: r2, a0: Math.atan2(s2.y - c.y, s2.x - c.x), sweep }];
  return { edit: { removeIds: [], addEntities, addConstraints, droppedSizes: [] }, curves };
}

export function planOffset(input: OffsetInput): OffsetPlan | { error: string } {
  const { sketch, ids } = input;
  if (!(input.mm > 0)) return { error: 'The distance must be more than zero.' };
  const picked = input.entities.find((e) => e.id === input.pick);
  if (!picked) return { error: 'Pick a line or an arc to offset.' };
  if (picked.kind === 'circle') return planCircle(input, picked);
  if (picked.kind !== 'line' && picked.kind !== 'projectedEdge' && picked.kind !== 'arc') return { error: 'Pick a line, copied edge or arc to offset.' };
  const byId = new Map(input.entities.map((e) => [e.id, e] as const));

  // The joins: coincident relations between point ends, and the points themselves.
  const joins = new Joins();
  for (const c of input.constraints) {
    if (!c.enabled || c.constraint.kind !== 'coincident') continue;
    const a = pointIdOf(byId, c.constraint.a);
    const b = pointIdOf(byId, c.constraint.b);
    if (a && b) joins.union(a, b);
  }
  const pieces = new Map<Id, Piece>();
  for (const e of input.entities) {
    if (e.kind === 'line' || e.kind === 'projectedEdge') pieces.set(e.id, { id: e.id, kind: 'line', s: e.start, e: e.end, centre: null });
    else if (e.kind === 'arc') pieces.set(e.id, { id: e.id, kind: 'arc', s: e.start, e: e.end, centre: e.center });
  }
  const chain = chainOf(input, joins, pieces);
  if ('error' in chain) return chain;
  const { items, closed } = chain;

  const frame: Frame = {
    groupAt: (id) => joins.find(id),
    pos: (id) => {
      const p = sketch.points.get(id);
      if (!p) throw new Error(`point ${id} is not in the sketch`);
      return p;
    },
  };

  // Each point of a joint is one new point. The original's point ids are kept for the originals only.
  const addEntities: SketchEntity[] = [];
  const addConstraints: SketchConstraint[] = [];
  const pairs: { original: Id; copy: Id; side: 1 | -1 }[] = [];
  const curves: Curve[] = [];

  if (!closed) {
    if (items[0]!.piece.kind === 'arc') return planOpenArc(input, items[0]!.piece);
    // One line: the copy is parallel to it at the distance, on the pointer's side, and its ends are tied square to the
    // original's ends by the offset relation (no joints, so the ends are free).
    const piece = items[0]!.piece;
    const a = frame.pos(piece.s);
    const b = frame.pos(piece.e);
    const u = unitOf(sub(b, a));
    const n = left(u);
    const side: 1 | -1 = dot(sub(input.pointer, a), n) >= 0 ? 1 : -1;
    const off = mul(n, side * input.mm);
    const p1 = ids.next('p');
    const p2 = ids.next('p');
    const copyId = ids.next('l');
    addEntities.push({ id: p1, kind: 'point', x: a.x + off.x, y: a.y + off.y });
    addEntities.push({ id: p2, kind: 'point', x: b.x + off.x, y: b.y + off.y });
    addEntities.push({ id: copyId, kind: 'line', start: p1, end: p2 });
    pairs.push({ original: piece.id, copy: copyId, side });
    const lineCurve: LineCurve = { kind: 'line', a: { x: a.x + off.x, y: a.y + off.y }, b: { x: b.x + off.x, y: b.y + off.y } };
    curves.push(lineCurve);
  } else {
    const outline = outlineOf(items, frame);
    const ccw = signedArea(outline) > 0;
    const nInt = ccw ? 1 : -1;
    // Inside when the pointer is inside the outline; otherwise outside.
    const inward = insidePolygon(outline, input.pointer) ? 1 : -1;
    const test = (d: number): boolean => closedCopies(items, frame, d, nInt, inward).ok;
    if (!test(input.mm)) {
      const max = largestValid(test, input.mm);
      const side = inward > 0 ? 'inside' : 'outside';
      return {
        error: `A distance of ${input.mm} mm is too large: the outline ${side} vanishes or turns round at that distance. The largest that works is ${max} mm.`,
      };
    }
    const built = closedCopies(items, frame, input.mm, nInt, inward);
    if (!built.ok) return { error: 'The offset cannot be made at this distance.' };
    // The points of the copy's joints, one per joint of the original.
    const pointOf = new Map<Id, Id>();
    for (const [g, v] of built.vertex) {
      const pid = ids.next('p');
      pointOf.set(g, pid);
      addEntities.push({ id: pid, kind: 'point', x: v.x, y: v.y });
    }
    items.forEach((it, i) => {
      const copy = built.copies[i]!;
      const copyId = ids.next(it.piece.kind === 'line' ? 'l' : 'a');
      const sPoint = pointOf.get(frame.groupAt(it.piece.s))!;
      const ePoint = pointOf.get(frame.groupAt(it.piece.e))!;
      if (copy.kind === 'line') {
        addEntities.push({ id: copyId, kind: 'line', start: sPoint, end: ePoint });
        const o = frame.pos(it.piece.e);
        const s0 = frame.pos(it.piece.s);
        const side: 1 | -1 = dot(sub(copy.a, s0), left(unitOf(sub(o, s0)))) >= 0 ? 1 : -1;
        pairs.push({ original: it.piece.id, copy: copyId, side });
        curves.push({ kind: 'line', a: copy.a, b: copy.b });
      } else {
        const cId = ids.next('p');
        const centre = frame.pos(it.piece.centre!);
        addEntities.push({ id: cId, kind: 'point', x: centre.x, y: centre.y });
        addEntities.push({ id: copyId, kind: 'arc', center: cId, start: sPoint, end: ePoint });
        const origR = len(sub(frame.pos(it.piece.s), centre));
        // An arc is traversed counter-clockwise, so its left is towards the centre: side +1 is a copy inside the arc.
        pairs.push({ original: it.piece.id, copy: copyId, side: copy.r < origR ? 1 : -1 });
        curves.push({ kind: 'arc', c: copy.c, r: copy.r, a0: copy.a0, sweep: copy.sweep } as ArcCurve);
      }
    });
    // Arc copies need no tangent relation: their radius relation (from the expansion) and the joint points give the tangency.
  }

  addConstraints.push({
    id: ids.next('c'),
    enabled: true,
    constraint: { kind: 'offset', pairs, value: { expr: input.expr } },
  });
  return { edit: { removeIds: [], addEntities, addConstraints, droppedSizes: [] }, curves };
}
