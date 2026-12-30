// A drawing of one part with its sizes: front, top and right view, and one from the corner, on an A4 sheet at a true scale. Lines and
// sizes come from the finished shape, so a drawing cannot say something else than the part. Lines stay lines (SVG): they print sharp.

import type { SheetMark, TessellatedBody } from '@cad/document';
import { AA, cross, dot, paint } from './render';
import { Solid, type V3 } from './solid';

type P2 = readonly [number, number];
type K = 0 | 1 | 2;

const less = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const at3 = (list: Float32Array, i: number): V3 => [list[i * 3]!, list[i * 3 + 1]!, list[i * 3 + 2]!];
const spot = (p: V3): string => p.map((x) => Math.round(x * 1000)).join();
const num = (x: number, digits = 2): string => String(Number(x.toFixed(digits)) + 0);

// ---------- what the shape says of itself ----------

export interface Round {
  readonly kind: 'hole' | 'boss' | 'corner';
  readonly radius: number;
  /** The direction of its middle line. */
  readonly axis: K;
  readonly middle: V3;
  /** A point on it, half way round. */
  readonly rim: V3;
  readonly from: number;
  readonly to: number;
  /** For a hole: nothing is in the way from end to end of the part. */
  readonly through: boolean;
  /** A corner that goes half way round, as the end of a slot does. No flat face says where it ends, so its middle gets a size. */
  readonly half?: true;
}

/** A flat face that leans one way: from a side it is a line with an angle. `ends` are its two ends, seen along `axis`. */
export interface Slant {
  readonly axis: K;
  readonly ends: readonly [V3, V3];
  /** Which way it looks. */
  readonly looks: V3;
}

/** A round face that gets wider, such as the seat of a countersunk screw. `angle` is the whole angle, in degrees. */
export interface Cone {
  readonly axis: K;
  readonly middle: V3;
  readonly radius: number;
  /** Its radius at the other end, when it has one. */
  readonly narrow?: number;
  readonly angle: number;
}

export interface Measures {
  readonly min: V3;
  readonly max: V3;
  /** For each direction, where the flat faces across it lie. */
  readonly levels: readonly [readonly number[], readonly number[], readonly number[]];
  readonly rounds: readonly Round[];
  readonly slants: readonly Slant[];
  readonly cones: readonly Cone[];
}

const TURN = 2 * Math.PI;
/** From this far round, a corner is the end of something: the corners of a box go a quarter round. */
const HALF = (150 * Math.PI) / 180;

/** The free part of a turn: the widest gap between the directions a round face looks in. */
function widestGap(angles: readonly number[]): number {
  const a = [...angles].sort((x, y) => x - y);
  return a.reduce((gap, x, i) => Math.max(gap, (i + 1 < a.length ? a[i + 1]! : a[0]! + TURN) - x), 0);
}

function slantOf(positions: Float32Array, count: number, n: V3): Slant | null {
  const axis = ([0, 1, 2] as const).find((k) => Math.abs(n[k]) < 1e-4);
  if (axis === undefined) return null;
  const [u, v] = [((axis + 1) % 3) as K, ((axis + 2) % 3) as K];
  let [low, high] = [at3(positions, 0), at3(positions, 0)];
  const far = (p: V3): number => p[v] * n[u] - p[u] * n[v];
  for (let i = 1; i < count; i++) {
    const p = at3(positions, i);
    if (far(p) < far(low)) low = p;
    if (far(p) > far(high)) high = p;
  }
  return far(high) - far(low) > 1e-3 ? { axis, ends: [low, high], looks: n } : null;
}

/** A cone along X, Y or Z: all its normals lean along that axis by the same amount. */
function coneOf(positions: Float32Array, normals: Float32Array, count: number): Cone | null {
  const axis = ([0, 1, 2] as const).find((k) => {
    const lean = normals[k]!;
    if (Math.abs(lean) < 0.02 || Math.abs(lean) > 0.999) return false;
    for (let i = 1; i < count; i++) if (Math.abs(normals[i * 3 + k]! - lean) > 1e-3) return false;
    return true;
  });
  if (axis === undefined) return null;
  const [u, v] = [((axis + 1) % 3) as K, ((axis + 2) % 3) as K];
  const wide = Math.hypot(normals[u]!, normals[v]!);
  // At each end of it, two points across from each other give the middle and the radius.
  let best = null as Cone | null;
  const all = Array.from({ length: count }, (_, i) => i);
  const heights = all.map((i) => at3(positions, i)[axis]);
  for (const h of [Math.min(...heights), Math.max(...heights)]) {
    const rim = all.filter((i) => Math.abs(heights[i]! - h) < 1e-3);
    if (rim.length < 3) continue;
    const a = rim[0]!;
    const b = rim.reduce((m, i) => (dot(at3(normals, i), at3(normals, a)) < dot(at3(normals, m), at3(normals, a)) ? i : m), a);
    const [p, q, m, n] = [at3(positions, a), at3(positions, b), at3(normals, a), at3(normals, b)];
    const dn = [(m[u] - n[u]) / wide, (m[v] - n[v]) / wide] as const;
    const size = dn[0] ** 2 + dn[1] ** 2;
    if (size < 1e-3) continue;
    const r = ((p[u] - q[u]) * dn[0] + (p[v] - q[v]) * dn[1]) / size;
    const middle = [0, 0, 0] as [number, number, number];
    middle[u] = p[u] - (r * m[u]) / wide;
    middle[v] = p[v] - (r * m[v]) / wide;
    middle[axis] = h;
    if (!rim.every((i) => Math.abs(Math.hypot(at3(positions, i)[u] - middle[u], at3(positions, i)[v] - middle[v]) - Math.abs(r)) < Math.max(0.01, Math.abs(r) * 0.002))) return null;
    const first: Cone | null = best;
    if (first && Math.abs(r) <= first.radius) best = { ...first, narrow: Math.abs(r) };
    else best = { axis, middle, radius: Math.abs(r), ...(first ? { narrow: first.radius } : {}), angle: (2 * Math.asin(Math.abs(normals[axis]!)) * 180) / Math.PI };
  }
  return best;
}

export function measuresOf(body: TessellatedBody): Measures | null {
  const solid = Solid.ofMesh(body);
  if (!solid) return null;
  const levels: [Set<number>, Set<number>, Set<number>] = [new Set(), new Set(), new Set()];
  const slants: Slant[] = [];
  const cones = new Map<string, Cone>();
  const found = new Map<string, { axis: K; middle: V3; radius: number; hollow: boolean; angles: number[]; from: number; to: number }>();
  for (const f of body.faces) {
    const count = f.positions.length / 3;
    if (count < 3) continue;
    const n0 = at3(f.normals, 0);
    let flat = true;
    for (let i = 1; i < count && flat; i++) flat = dot(n0, at3(f.normals, i)) > 1 - 1e-5;
    if (flat) {
      const k = n0.findIndex((x) => Math.abs(x) > 1 - 1e-5);
      if (k >= 0) levels[k as K].add(Math.round(at3(f.positions, 0)[k as K] * 1000) / 1000);
      else {
        const s = slantOf(f.positions, count, n0);
        if (s) slants.push(s);
      }
      continue;
    }
    // A cylinder along X, Y or Z: no normal leans along it, and point minus radius times normal is one line.
    const axis = ([0, 1, 2] as const).find((k) => { for (let i = 0; i < count; i++) if (Math.abs(f.normals[i * 3 + k]!) > 1e-3) return false; return true; });
    if (axis === undefined) {
      const c = coneOf(f.positions, f.normals, count);
      if (c) cones.set([c.axis, ...c.middle.filter((_, k) => k !== c.axis), c.radius, c.angle].map((x) => Math.round(x * 100)).join(), c);
      continue;
    }
    const [u, v] = [((axis + 1) % 3) as K, ((axis + 2) % 3) as K];
    let far = 0;
    for (let i = 1; i < count; i++) if (dot(at3(f.normals, i), n0) < dot(at3(f.normals, far), n0)) far = i;
    const [p, q, m] = [at3(f.positions, 0), at3(f.positions, far), at3(f.normals, far)];
    const dn = [n0[u] - m[u], n0[v] - m[v]] as const;
    const r = ((p[u] - q[u]) * dn[0] + (p[v] - q[v]) * dn[1]) / (dn[0] ** 2 + dn[1] ** 2);
    const c = [p[u] - r * n0[u], p[v] - r * n0[v]] as const;
    let round = Number.isFinite(r) && Math.abs(r) > 1e-3;
    let [from, to] = [Infinity, -Infinity];
    const angles: number[] = [];
    for (let i = 0; i < count && round; i++) {
      const [x, n] = [at3(f.positions, i), at3(f.normals, i)];
      round = Math.hypot(x[u] - r * n[u] - c[0], x[v] - r * n[v] - c[1]) < Math.max(0.01, Math.abs(r) * 0.002);
      from = Math.min(from, x[axis]);
      to = Math.max(to, x[axis]);
      angles.push(Math.atan2(x[v] - c[1], x[u] - c[0]));
    }
    if (!round) continue;
    const middle = [0, 0, 0] as [number, number, number];
    [middle[u], middle[v]] = c;
    const key = [axis, ...[c[0], c[1], r].map((x) => Math.round(x * 100))].join();
    // The two halves of one hole count as one, and so do two pieces of it above each other.
    const known = found.get(key);
    found.set(key, known ? { ...known, angles: [...known.angles, ...angles], from: Math.min(known.from, from), to: Math.max(known.to, to) } : { axis, middle, radius: Math.abs(r), hollow: r < 0, angles, from, to });
  }
  const min = [...solid.min] as [number, number, number];
  const max = [...solid.max] as [number, number, number];
  const rounds = [...found.values()].map((f): Round => {
    const whole = widestGap(f.angles) < Math.PI / 2;
    // Looked at along its middle line: no material anywhere on it.
    const [u, v] = [((f.axis + 1) % 3) as K, ((f.axis + 2) % 3) as K];
    let through = whole && f.hollow;
    for (let i = 0; i <= 60 && through; i++) {
      const p = [0, 0, 0] as [number, number, number];
      p[f.axis] = solid.min[f.axis] + ((solid.max[f.axis] - solid.min[f.axis]) * (i + 0.5)) / 61;
      p[u] = f.middle[u] + 0.0137;
      p[v] = f.middle[v] + 0.0071;
      through = !solid.has(p);
    }
    const half = Math.atan2(f.angles.reduce((s, a) => s + Math.sin(a), 0), f.angles.reduce((s, a) => s + Math.cos(a), 0));
    const rim = [...f.middle] as [number, number, number];
    rim[u] += f.radius * Math.cos(half);
    rim[v] += f.radius * Math.sin(half);
    if (!f.hollow) for (const k of [u, v]) {
      // The triangles lie a little inside a round face, so its true end is written: 36, not 35.97.
      const near = f.radius * 0.02;
      if (Math.abs(min[k] - (f.middle[k] - f.radius)) < near) min[k] = f.middle[k] - f.radius;
      if (Math.abs(max[k] - (f.middle[k] + f.radius)) < near) max[k] = f.middle[k] + f.radius;
    }
    const end = !whole && TURN - widestGap(f.angles) > HALF;
    return { kind: whole ? (f.hollow ? 'hole' : 'boss') : 'corner', radius: f.radius, axis: f.axis, middle: f.middle, rim, from: f.from, to: f.to, through, ...(end ? { half: true as const } : {}) };
  });
  return { min, max, levels: levels.map((s) => [...s].sort((a, b) => a - b)) as unknown as Measures['levels'], rounds, slants, cones: [...cones.values()] };
}

// ---------- lines ----------

/** Two faces that meet this smoothly have no line between them. */
const SMOOTH = Math.cos((6 * Math.PI) / 180);

/** The edges a person sees as edges: not the seam of a round face, and not the line where a rounding begins. */
function sharpEdges(body: TessellatedBody): V3[][] {
  const near = new Map<string, Map<number, V3>>();
  body.faces.forEach((f, k) => {
    for (let i = 0; i < f.positions.length / 3; i++) {
      const key = spot(at3(f.positions, i));
      const faces = near.get(key) ?? new Map<number, V3>();
      if (!faces.has(k)) faces.set(k, at3(f.normals, i));
      near.set(key, faces);
    }
  });
  return body.edges.flatMap((e) => {
    const points = Array.from({ length: e.points.length / 3 }, (_, i) => at3(e.points, i));
    if (points.length < 2) return [];
    const m = Math.floor((points.length - 1) / 2);
    const [a, b] = [near.get(spot(points[m]!)), near.get(spot(points[m + 1]!))];
    if (a && b) {
      const both = [...a].filter(([k]) => b.has(k)).map(([, n]) => n);
      if (both.length > 0 && both.every((n) => dot(n, both[0]!) > SMOOTH)) return [];
    }
    return [points];
  });
}

/** Where a round face turns away from the eye: the sides of a cylinder have no edge there, and are drawn all the same. */
function outlines(body: TessellatedBody, eye: V3): V3[][] {
  const pieces: [V3, V3][] = [];
  for (const f of body.faces) {
    const s = Float32Array.from({ length: f.normals.length / 3 }, (_, i) => dot(at3(f.normals, i), eye));
    if (s.every((x) => Math.abs(x - s[0]!) < 1e-4)) continue;
    for (let t = 0; t + 2 < f.indices.length; t += 3) {
      const corner = [f.indices[t]!, f.indices[t + 1]!, f.indices[t + 2]!];
      if (corner.every((i) => Math.abs(s[i]!) < 1e-3)) continue;
      const cut = [0, 1, 2].flatMap((k): V3[] => {
        const [i, j] = [corner[k]!, corner[(k + 1) % 3]!];
        if (s[i]! >= -1e-6 === s[j]! >= -1e-6) return [];
        const w = Math.max(0, Math.min(1, s[i]! / (s[i]! - s[j]!)));
        const [p, q] = [at3(f.positions, i), at3(f.positions, j)];
        return [[p[0] + (q[0] - p[0]) * w, p[1] + (q[1] - p[1]) * w, p[2] + (q[2] - p[2]) * w]];
      });
      if (cut.length === 2 && spot(cut[0]!) !== spot(cut[1]!)) pieces.push([cut[0]!, cut[1]!]);
    }
  }
  // Pieces that touch become one line, so that a dashed line is dashed evenly.
  const ends = new Map<string, number[]>();
  pieces.forEach((p, i) => p.forEach((x) => ends.set(spot(x), [...(ends.get(spot(x)) ?? []), i])));
  const used = new Set<number>();
  return pieces.flatMap((p, i) => {
    if (used.has(i)) return [];
    used.add(i);
    const line: V3[] = [...p];
    for (const front of [false, true]) {
      for (;;) {
        const tip = front ? line[0]! : line.at(-1)!;
        const next = ends.get(spot(tip))?.find((x) => !used.has(x));
        if (next === undefined) break;
        used.add(next);
        const [a, b] = pieces[next]!;
        const other = spot(a) === spot(tip) ? b : a;
        if (front) line.unshift(other);
        else line.push(other);
      }
    }
    return [line];
  });
}

interface Side {
  readonly right: V3;
  readonly up: V3;
  readonly eye: V3;
}

interface Drawn {
  readonly seen: readonly (readonly P2[])[];
  readonly hidden: readonly (readonly P2[])[];
  readonly low: P2;
  readonly high: P2;
}

/** The lines of a body from one side, in mm of the model: those that are seen, and those behind something. */
function linesOf(body: TessellatedBody, side: Side): Drawn {
  const lines = [...sharpEdges(body), ...outlines(body, side.eye)];
  const span = (d: V3): P2 => {
    let [lo, hi] = [Infinity, -Infinity];
    for (const f of body.faces) for (let i = 0; i < f.positions.length / 3; i++) {
      const x = dot(at3(f.positions, i), d);
      lo = Math.min(lo, x);
      hi = Math.max(hi, x);
    }
    return [lo, hi];
  };
  const [[r0, r1], [u0, u1], [e0, e1]] = [span(side.right), span(side.up), span(side.eye)];
  const [W, H] = [700 * AA, 700 * AA];
  const scale = (W * 0.96) / Math.max(r1 - r0, u1 - u0, 1e-6);
  const [cx, cy] = [W / 2 - ((r0 + r1) / 2) * scale, H / 2 + ((u0 + u1) / 2) * scale];
  const { depth, slack } = paint([{ ...body, edges: [] }], { W, H, ...side, scale, cx, cy, reach: e1 - e0 }, () => [0, 0, 0]);
  const free = (p: V3): boolean => {
    const [x, y, z] = [Math.floor(cx + dot(p, side.right) * scale), Math.floor(cy - dot(p, side.up) * scale), dot(p, side.eye)];
    return [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]].some(([dx, dy]) => {
      const [a, b] = [x + dx!, y + dy!];
      return a < 0 || b < 0 || a >= W || b >= H || z >= depth[b * W + a]! - slack;
    });
  };
  const seen: P2[][] = [];
  const hidden: P2[][] = [];
  const flat = (p: V3): P2 => [dot(p, side.right), dot(p, side.up)];
  for (const line of lines) {
    // Small steps along the line; each knows whether it is seen.
    const walk = line.slice(1).flatMap((q, i) => {
      const p = line[i]!;
      const steps = Math.max(1, Math.ceil((Math.hypot(...less(q, p)) * scale) / 3));
      return Array.from({ length: steps }, (_, s) => {
        const part = (t: number): V3 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
        return { a: part(s / steps), b: part((s + 1) / steps), corner: s === 0, free: free(part((s + 0.5) / steps)) };
      });
    });
    // A few steps that differ from what is before and after them are noise of the depth picture.
    for (let i = 0; i < walk.length; ) {
      let j = i;
      while (j < walk.length && walk[j]!.free === walk[i]!.free) j++;
      if (j - i < 4 && i > 0 && j < walk.length) for (let k = i; k < j; k++) walk[k]!.free = walk[i - 1]!.free;
      i = j;
    }
    for (let i = 0; i < walk.length; ) {
      let j = i;
      while (j < walk.length && walk[j]!.free === walk[i]!.free) j++;
      const run = walk.slice(i, j);
      (walk[i]!.free ? seen : hidden).push([flat(run[0]!.a), ...run.slice(1).filter((s) => s.corner).map((s) => flat(s.a)), flat(run.at(-1)!.b)]);
      i = j;
    }
  }
  const once = (list: P2[][]): P2[][] => {
    const known = new Set<string>();
    return list.filter((l) => {
      if (l.every((p) => Math.hypot(p[0] - l[0]![0], p[1] - l[0]![1]) < 0.01)) return false;
      const name = l.map((p) => p.map((x) => Math.round(x * 20)).join()).join(' ');
      const back = [...l].reverse().map((p) => p.map((x) => Math.round(x * 20)).join()).join(' ');
      if (known.has(name) || known.has(back)) return false;
      known.add(name);
      return true;
    });
  };
  return { seen: once(seen), hidden: once(hidden), low: [r0, u0], high: [r1, u1] };
}

// ---------- the sheet ----------

const SHEET = [297, 210] as const;
const EDGE = 10;
const TITLE = 16;
/** Room for the sizes beside a view (mm on paper). */
const ROOM = 24;
const SCALES = [10, 5, 2, 1, 1 / 2, 1 / 5, 1 / 10, 1 / 20, 1 / 50];
const T = 1 / Math.sqrt(3);
const VIEWS = {
  front: { title: 'Front', right: [1, 0, 0], up: [0, 0, 1], eye: [0, -1, 0], axis: 1, u: 0, v: 2 },
  top: { title: 'Top', right: [1, 0, 0], up: [0, 1, 0], eye: [0, 0, 1], axis: 2, u: 0, v: 1 },
  right: { title: 'Right', right: [0, 1, 0], up: [0, 0, 1], eye: [1, 0, 0], axis: 0, u: 1, v: 2 },
} as const;
const CORNER: Side = { eye: [T, -T, T], right: [Math.SQRT1_2, Math.SQRT1_2, 0], up: cross([T, -T, T], [Math.SQRT1_2, Math.SQRT1_2, 0]) };

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const f1 = (x: number): string => x.toFixed(2);
const pathOf = (lines: readonly (readonly P2[])[], to: (p: P2) => P2): string => lines.map((l) => l.map((p, i) => `${i === 0 ? 'M' : 'L'}${to(p).map((x) => x.toFixed(3)).join(' ')}`).join('')).join('');
const line = (a: P2, b: P2, more = 'class="size"'): string => `<line ${more} x1="${f1(a[0])}" y1="${f1(a[1])}" x2="${f1(b[0])}" y2="${f1(b[1])}"/>`;
const words = (at: P2, s: string, more = ''): string => `<text x="${f1(at[0])}" y="${f1(at[1])}"${more}>${esc(s)}</text>`;

/** Moves labels apart that would stand on each other, each as little as it can. */
function apart(wanted: readonly number[], step: number): number[] {
  const out = [...wanted];
  for (let round = 0; round < 200; round++) {
    let moved = false;
    for (let i = 1; i < out.length; i++) {
      const short = step - (out[i]! - out[i - 1]!);
      if (short <= 1e-6) continue;
      out[i - 1]! -= short / 2;
      out[i]! += short / 2;
      moved = true;
    }
    if (!moved) break;
  }
  return out;
}

/** The arc of an angle (mm on paper). */
const ARC = 7;
const MOST_SLANTS = 12;

const MOST = 14;

/** The places that get a size along one side of a view: flat faces and middles of holes. With too many, the first of each row stay. */
function placesAlong(m: Measures, along: K, axis: K | null, withFaces: boolean): number[] {
  const middles = m.rounds.filter((r) => r.axis === axis && (r.kind !== 'corner' || r.half)).map((r) => r.middle[along]);
  const leaning = m.slants.filter((s) => s.axis === axis).flatMap((s) => s.ends.map((p) => p[along]));
  return [...new Set([...(withFaces ? m.levels[along] : []), ...middles, ...leaning, m.min[along], m.max[along]].map((x) => Math.round(x * 100) / 100))].sort((a, b) => a - b);
}

function marks(m: Measures, along: K, axis: K | null, withFaces: boolean): { readonly list: number[]; readonly left: boolean } {
  const all = placesAlong(m, along, axis, withFaces);
  if (all.length <= MOST) return { list: all, left: false };
  const must = new Set([all[0]!, all.at(-1)!]);
  const every = Math.ceil(all.length / (MOST - 2));
  return { list: all.filter((x, i) => must.has(x) || i % every === 0), left: true };
}

const PLAIN: Readonly<Record<string, string>> = { hole: 'hole', boss: 'round', corner: 'corner' };

/** A size or a note that was added by hand. `index` is its place among those of the program. */
export type AddedMark = Pick<SheetMark, 'view' | 'from' | 'to' | 'at' | 'text'> & { readonly index: number };

export interface DrawnPart {
  readonly id?: string;
  readonly added?: readonly AddedMark[];
  readonly name: string;
  readonly count: number;
  readonly mesh: TessellatedBody;
}

/** Whether a place of the view, from its corner, is an end of a line or the middle of something round. */
function onShape(p: P2, lines: Drawn, middles: readonly P2[]): boolean {
  const [x, y] = [p[0] + lines.low[0], p[1] + lines.low[1]];
  const here = (q: P2): boolean => Math.abs(q[0] - x) < 0.06 && Math.abs(q[1] - y) < 0.06;
  return middles.some(here) || [...lines.seen, ...lines.hidden].some((l) => l.some(here));
}

/** A size or a note that was added by hand. A size whose points are no longer on the part says so: a drawing must not lie. */
function addedMark(a: AddedMark, lines: Drawn, middles: readonly P2[], to: (p: P2) => P2): string {
  const paper = (p: P2): P2 => to([p[0] + lines.low[0], p[1] + lines.low[1]]);
  const [end, at] = [paper(a.to), paper(a.at)];
  const group = (lost: boolean, inside: string): string => `<g class="added${lost ? ' lost' : ''}" data-mark="${a.index}">${inside}</g>`;
  if (!a.from) {
    const left = end[0] <= at[0];
    return group(false, line(end, [at[0] + (left ? -0.8 : 0.8), at[1] - 1]) + `<circle class="dot" cx="${f1(end[0])}" cy="${f1(end[1])}" r="0.5"/>` + words(at, a.text ?? '', left ? '' : ' text-anchor="end"'));
  }
  const start = paper(a.from);
  const lost = !onShape(a.from, lines, middles) || !onShape(a.to, lines, middles);
  const between = (k: 0 | 1): boolean => at[k] >= Math.min(start[k], end[k]) && at[k] <= Math.max(start[k], end[k]);
  const d = [a.to[0] - a.from[0], a.to[1] - a.from[1]] as const;
  // Above or below the points: across. Beside them: up. Else straight from one to the other.
  const way = Math.abs(d[1]) < 1e-3 || (between(0) && !between(1)) ? 0 : Math.abs(d[0]) < 1e-3 || (between(1) && !between(0)) ? 1 : 2;
  let [p, q]: [P2, P2] = way === 0 ? [[start[0], at[1]], [end[0], at[1]]] : way === 1 ? [[at[0], start[1]], [at[0], end[1]]] : [start, end];
  if (way === 2) {
    const long = Math.hypot(end[0] - start[0], end[1] - start[1]) || 1;
    const n: P2 = [(start[1] - end[1]) / long, (end[0] - start[0]) / long];
    const off = (at[0] - start[0]) * n[0] + (at[1] - start[1]) * n[1];
    [p, q] = [[start[0] + n[0] * off, start[1] + n[1] * off], [end[0] + n[0] * off, end[1] + n[1] * off]];
  }
  const value = num(way === 2 ? Math.hypot(d[0], d[1]) : Math.abs(d[way]));
  const long = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
  const e: P2 = [(q[0] - p[0]) / long, (q[1] - p[1]) / long];
  const arrow = (tip: P2, s: number): string => `<path class="tip" d="M${f1(tip[0])} ${f1(tip[1])}L${f1(tip[0] + s * e[0] * 1.8 - e[1] * 0.5)} ${f1(tip[1] + s * e[1] * 1.8 + e[0] * 0.5)}L${f1(tip[0] + s * e[0] * 1.8 + e[1] * 0.5)} ${f1(tip[1] + s * e[1] * 1.8 - e[0] * 0.5)}Z"/>`;
  // The number stands on the line where it was put, and is read from the left or from below.
  const along = Math.min(long, Math.max(0, (at[0] - p[0]) * e[0] + (at[1] - p[1]) * e[1]));
  let turn = (Math.atan2(e[1], e[0]) * 180) / Math.PI;
  if (turn >= 89.9) turn -= 180;
  if (turn < -90.1) turn += 180;
  const middle: P2 = [p[0] + e[0] * along, p[1] + e[1] * along];
  const t = (turn * Math.PI) / 180;
  const above: P2 = [middle[0] + Math.sin(t) * 0.9, middle[1] - Math.cos(t) * 0.9];
  return group(lost, line(start, p) + line(end, q) + line(p, q) + arrow(p, 1) + arrow(q, -1) + `<text transform="translate(${f1(above[0])} ${f1(above[1])}) rotate(${f1(turn)})" text-anchor="middle">${lost ? 'moved: place it again' : value}</text>`);
}

/** One sheet for one part, as an SVG of its own. */
export function drawPart(part: DrawnPart, title: string): string | null {
  const all = measuresOf(part.mesh);
  if (!all) return null;
  // The teeth of a gear have a hundred slants: sizes for some of them would only hide the others.
  const crowded = new Set(([0, 1, 2] as const).filter((k) => all.slants.filter((s) => s.axis === k).length > MOST_SLANTS));
  const m: Measures = { ...all, slants: all.slants.filter((s) => !crowded.has(s.axis)) };
  const size = less(m.max, m.min);
  const free = [SHEET[0] - 2 * EDGE - 3 * ROOM, SHEET[1] - 2 * EDGE - TITLE - 3 * ROOM + 6] as const;
  const scale = SCALES.find((s) => (size[0] + size[1]) * s <= free[0] && (size[2] + size[1]) * s <= free[1]) ?? 1 / 100;
  const [w, d, h] = size.map((x) => x * scale) as [number, number, number];
  const spare = [free[0] - w - d, free[1] - h - d] as const;
  // Top above front, right beside front: each view lies on the side it is seen from.
  const x0 = EDGE + ROOM + Math.min(spare[0] / 3, 12);
  const y1 = SHEET[1] - EDGE - TITLE - ROOM + 4 - Math.min(spare[1] / 3, 8);
  const x1 = x0 + w + ROOM + Math.min(spare[0] / 3, 14);
  const topY = y1 - h - ROOM - Math.min(spare[1] / 3, 8);
  const corner = { front: [x0, y1], top: [x0, topY], right: [x1, y1] } as const;
  const out: string[] = [];
  let some = crowded.size > 0;
  for (const key of ['front', 'top', 'right'] as const) {
    const v = VIEWS[key];
    const side: Side = { right: v.right, up: v.up, eye: v.eye };
    const lines = linesOf(part.mesh, side);
    const [ox, oy] = corner[key];
    const to = (p: P2): P2 => [ox + (p[0] - lines.low[0]) * scale, oy - (p[1] - lines.low[1]) * scale];
    const [wide, high] = [(lines.high[0] - lines.low[0]) * scale, (lines.high[1] - lines.low[1]) * scale];
    // What a click on the sheet needs to know: where the view lies, its scale, and the exact places in it.
    const exact = [v.u, v.v].map((k) => placesAlong(m, k, v.axis, true).map((x) => num(x - lines.low[k === v.u ? 0 : 1], 3)).join(' '));
    out.push(`<g data-view="${key}" data-x="${f1(ox)}" data-y="${f1(oy)}" data-scale="${scale}" data-wide="${f1(wide)}" data-high="${f1(high)}" data-across="${exact[0]}" data-upward="${exact[1]}"><path class="hidden" d="${pathOf(lines.hidden, to)}"/><path class="seen" d="${pathOf(lines.seen, to)}"/>`);
    out.push(words([ox + wide / 2, oy - high - (key === 'top' ? 13 : 4)], v.title, ' class="view"'));

    // Middle lines, and one label for each kind of hole or corner that is seen round from here.
    const kinds = new Map<string, Round[]>();
    for (const r of m.rounds) {
      if (r.axis !== v.axis) continue;
      const [cx, cy] = to([r.middle[v.u], r.middle[v.v]]);
      const arm = r.radius * scale + 1.5;
      if (r.kind !== 'corner' || r.half) out.push(line([cx - arm, cy], [cx + arm, cy], 'class="middle"'), line([cx, cy - arm], [cx, cy + arm], 'class="middle"'));
      const deep = r.kind === 'hole' && !r.through ? `, ${num(r.to - r.from)} deep` : '';
      const name = r.kind === 'corner' ? `R${num(r.radius)}` : `⌀${num(r.radius * 2)}${deep}`;
      // The ends of a slot and the corners of a pocket each have a label, also when their radius is the same.
      const kind = `${r.half ? 'end' : PLAIN[r.kind]} ${name}`;
      kinds.set(kind, [...(kinds.get(kind) ?? []), r]);
    }
    for (const c of m.cones) if (c.axis === v.axis) {
      const name = `cone ⌀${num(c.radius * 2)}${c.narrow === undefined ? '' : ` to ⌀${num(c.narrow * 2)}`} × ${num(c.angle, 1)}°`;
      // Drawn as the round it is widest at.
      kinds.set(name, [...(kinds.get(name) ?? []), { kind: 'boss', radius: c.radius, axis: c.axis, middle: c.middle, rim: c.middle, from: 0, to: 0, through: false }]);
    }
    const arcs = new Map<string, { readonly count: number; readonly draw: (text: string) => string[] }>();
    for (const s of m.slants) {
      if (s.axis !== v.axis) continue;
      const [a, b] = s.ends.map((p) => to([p[v.u], p[v.v]])).sort((p, q) => q[1] - p[1]) as [P2, P2];
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const angle = (Math.atan2(a[1] - b[1], Math.abs(b[0] - a[0])) * 180) / Math.PI;
      const text = `${num(angle, 1)}°`;
      if (long < ARC + 2) {
        // Too short for an arc, as most chamfers are: a line to its middle.
        const middle = [0, 1, 2].map((k) => (s.ends[0][k]! + s.ends[1][k]!) / 2) as unknown as V3;
        kinds.set(`slant ${text}`, [...(kinds.get(`slant ${text}`) ?? []), { kind: 'corner', radius: 0, axis: s.axis, middle, rim: middle, from: 0, to: 0, through: false }]);
        continue;
      }
      // From its lower end: a level line, and the arc between the two.
      const way = b[0] >= a[0] ? 1 : -1;
      const turn = (angle * Math.PI) / 180;
      const tip = (r: number, t: number): P2 => [a[0] + way * r * Math.cos(t), a[1] - r * Math.sin(t)];
      const [from, end, mid] = [tip(ARC, 0), tip(ARC, turn), tip(ARC + 1.5, turn / 2)];
      // The same angle again is counted, not drawn again.
      const known = arcs.get(text);
      arcs.set(text, known ? { ...known, count: known.count + 1 } : { count: 1, draw: (said) => [line(a, tip(ARC + 2, 0)), `<path class="size" d="M${from.map(f1).join(' ')}A${ARC} ${ARC} 0 0 ${way > 0 ? 0 : 1} ${end.map(f1).join(' ')}"/>`, words([mid[0], mid[1] + 1], said, way > 0 ? '' : ' text-anchor="end"')] });
    }
    for (const [text, a] of arcs) out.push(...a.draw(a.count > 1 ? `${a.count} × ${text}` : text));
    const labels = [...kinds].slice(0, 8).map(([name, list]) => {
      // The one nearest to the right edge: its line crosses the least.
      const r = list.reduce((a, b) => (b.middle[v.u] + b.middle[v.v] * 0.01 > a.middle[v.u] + a.middle[v.v] * 0.01 ? b : a));
      return { text: `${list.length > 1 ? `${list.length} × ` : ''}${name.slice(name.indexOf(' ') + 1)}`, r, at: r.kind === 'corner' ? to([r.rim[v.u], r.rim[v.v]]) : to([r.middle[v.u], r.middle[v.v]]) };
    }).sort((a, b) => a.at[1] - b.at[1]);
    const heights = apart(labels.map((l) => l.at[1] - 3), 4.4);
    labels.forEach((l, i) => {
      const end: P2 = [ox + wide + 5, heights[i]!];
      const far = Math.hypot(end[0] - l.at[0], end[1] - l.at[1]) || 1;
      const reach = l.r.kind === 'corner' ? 0 : l.r.radius * scale;
      const start: P2 = [l.at[0] + ((end[0] - l.at[0]) / far) * reach, l.at[1] + ((end[1] - l.at[1]) / far) * reach];
      out.push(line(start, end), `<circle class="dot" cx="${f1(start[0])}" cy="${f1(start[1])}" r="0.5"/>`, words([end[0] + 0.8, end[1] + 1], l.text));
    });

    // Distances from the lower left corner of the view, each at its own line.
    const across = marks(m, v.u, v.axis, key === 'front' || key === 'right');
    const upward = marks(m, v.v, v.axis, key !== 'right');
    some ||= across.left || upward.left;
    if (key !== 'top' || across.list.length > 2) {
      const under = key !== 'top';
      const places = across.list.map((x) => ox + (x - lines.low[0]) * scale);
      const stand = apart(places, 3.6);
      across.list.forEach((x, i) => {
        const [y, way] = under ? [oy, 1] : [oy - high, -1];
        const [a, b, c]: P2[] = [[places[i]!, y + way], [places[i]!, y + way * 3], [stand[i]!, y + way * 6]];
        out.push(line(a!, b!), line(b!, c!), `<text transform="translate(${f1(c![0] + 1)} ${f1(c![1] + way)}) rotate(-90)" text-anchor="${under ? 'end' : 'start'}">${num(x - m.min[v.u])}</text>`);
      });
    }
    if (key !== 'right' || upward.list.length > 2) {
      const places = upward.list.map((x) => oy - (x - lines.low[1]) * scale);
      const stand = apart([...places].reverse(), 3.6).reverse();
      upward.list.forEach((x, i) => {
        const [a, b, c]: P2[] = [[ox - 1, places[i]!], [ox - 3, places[i]!], [ox - 6, stand[i]!]];
        out.push(line(a!, b!), line(b!, c!), words([c![0] - 0.8, c![1] + 1], num(x - m.min[v.v]), ' text-anchor="end"'));
      });
    }
    out.push('</g>');
    for (const a of part.added ?? []) if (a.view === key) out.push(addedMark(a, lines, m.rounds.filter((r) => r.axis === v.axis).map((r) => [r.middle[v.u], r.middle[v.v]]), to));
  }
  const iso = linesOf(part.mesh, CORNER);
  // Above the right view, or beside it: where it can be drawn larger.
  const places = [
    [x1 - ROOM / 3, EDGE + 2, SHEET[0] - EDGE - 4, Math.min(topY + 4, y1 - h - 14)],
    [x1 + d + ROOM, EDGE + 2, SHEET[0] - EDGE - 4, SHEET[1] - EDGE - TITLE - 4],
  ] as const;
  const fits = places.map((p) => Math.min((p[2] - p[0]) / (iso.high[0] - iso.low[0]), (p[3] - p[1]) / (iso.high[1] - iso.low[1])) * 0.86);
  const best = fits[1]! > fits[0]! ? 1 : 0;
  const [box, fit] = [places[best], fits[best]!];
  if (fit > 0) {
    const to = (p: P2): P2 => [(box[0] + box[2]) / 2 + (p[0] - (iso.low[0] + iso.high[0]) / 2) * fit, (box[1] + box[3]) / 2 - (p[1] - (iso.low[1] + iso.high[1]) / 2) * fit];
    out.push(`<path class="seen" data-view="corner" d="${pathOf(iso.seen, to)}"/>`);
  }
  const ratio = scale >= 1 ? `${num(scale)}:1` : `1:${num(1 / scale)}`;
  const base = SHEET[1] - EDGE;
  const cells: [number, string, string][] = [
    [EDGE + 3, part.count > 1 ? `Part, ${part.count} needed` : 'Part', part.name],
    [EDGE + 100, 'Model', title],
    [EDGE + 170, 'Size (mm)', `${num(size[0])} × ${num(size[1])} × ${num(size[2])}`],
    [EDGE + 240, 'Scale on A4', ratio],
  ];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SHEET[0]} ${SHEET[1]}" width="${SHEET[0]}mm" height="${SHEET[1]}mm" role="img"${part.id === undefined ? '' : ` data-body="${esc(part.id)}"`} aria-label="${esc(`Drawing of ${part.name}`)}"><style>${INK}</style><rect width="${SHEET[0]}" height="${SHEET[1]}" fill="#fff"/><rect class="frame" x="${EDGE}" y="${EDGE}" width="${SHEET[0] - 2 * EDGE}" height="${SHEET[1] - 2 * EDGE}"/>${line([EDGE, base - TITLE], [SHEET[0] - EDGE, base - TITLE], 'class="frame"')}
${out.join('\n')}
${cells.map(([x, head, text]) => words([x, base - TITLE + 5], head, ' class="head"') + words([x, base - 4.5], text.length > 42 ? `${text.slice(0, 40)}…` : text, ' class="title"')).join('')}
${some ? words([EDGE + 3, EDGE + 5], 'Not every size is written here.', ' class="head"') : ''}</svg>`;
}

const INK = `path{fill:none;stroke-linecap:round;stroke-linejoin:round}.seen{stroke:#111;stroke-width:.35}.hidden{stroke:#8a8f98;stroke-width:.18;stroke-dasharray:1.6 1}.size{stroke:#2563a8;stroke-width:.13}.middle{stroke:#b45309;stroke-width:.13;stroke-dasharray:2.4 .6 .5 .6}.dot{fill:#2563a8}.tip{fill:#2563a8;stroke:none}.lost .size{stroke:#c62828}.lost text{fill:#c62828}.lost .tip{fill:#c62828}.frame{fill:none;stroke:#111;stroke-width:.35}text{font:2.8px system-ui,sans-serif;fill:#1c2028}.view{font-size:3px;fill:#5a6270;text-anchor:middle}.head{font-size:2.5px;fill:#5a6270}.title{font-size:4.2px;font-weight:600}`;

/** All drawings on one page of HTML, one A4 sheet each, to read, to print and to keep. */
export function drawingsPage(title: string, sheets: readonly string[]): string {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}: drawings</title><style>
:root { color-scheme: light; }
body { margin: 0; padding: 20px; background: #e9ebee; }
svg { display: block; width: 100%; height: auto; max-width: 1200px; margin: 0 auto 20px; box-shadow: 0 1px 4px rgb(0 0 0 / 25%); }
@page { size: A4 landscape; margin: 0; }
@media print { body { padding: 0; background: none; } svg { width: 297mm; max-width: none; height: 209.5mm; margin: 0; box-shadow: none; break-after: page; } svg:last-of-type { break-after: auto; } }
</style></head><body>${sheets.join('\n')}</body></html>
`;
}
