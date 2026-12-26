// Sketch blocks of the CAD language (ADR-019): shapes and constraints to sketch entities.
//
// A shape with stated places ("rect(center: (0, 0), size: (width, 20 mm))") becomes ordinary points, lines and arcs with the
// constraints that hold them there, so a person can edit it in the sketcher like any other sketch. A point written with
// `guess` is free, and only constraints place it. The coordinates stored are the values of the expressions now; the solver
// recomputes them on every build.

import { localToModel, yDirOf } from '../geometry/frames';
import type { PlaneFrame, V3 } from '../geometry/frames';
import { beltLength, GT2 } from './belts';
import { hullOf } from './hull';
import type { ExtraSketchEntity, Id, PointSel, ScalarInput, SketchConstraint, SketchConstraintKind, SketchEntity } from '../schema/types';
import { SKETCH_ORIGIN_ID } from '../schema/types';
import { curvesFromSolved, detectProfiles, ellipsesFromSolved, regionKey, type DetectedRegion, type ProfileAnalysis } from '../sketch/profiles';
import { textCurves } from '../sketch/text-outline';
import type { FlatEntity } from '../sketch/flat';
import type { Steps } from './compile-steps';
import type { Bound, Len } from './compile-types';
import { closest, OP_BY_NAME, OPS, type OpSpec } from './catalog';
import type { Statement, Value, SourceSpan } from './syntax';

/** Where the size of a dimension stands in the text. `labelled`: it is a line of its own, which can also say where its label is. */
export interface SizePlace {
  readonly span: SourceSpan;
  readonly labelled: boolean;
}

export interface SketchData {
  readonly id: Id;
  readonly entities: SketchEntity[];
  readonly extra: ExtraSketchEntity[];
  readonly constraints: SketchConstraint[];
  /** A shape's name to the curves it made, in order. */
  readonly groups: Map<string, Id[]>;
  /** Points and circles placed only by constraints, with where their guess stands in the text. Everything else follows from stated sizes. */
  readonly guesses: Map<Id, SourceSpan>;
  /** Dimensions, with where their size stands in the text. The copies of a grid or a ring share one place. */
  readonly sizes: Map<Id, SizePlace>;
  onFace: boolean;
  /** The gears drawn here, for the ones that run with them. */
  readonly gears: Map<string, GearShape>;
  /** The toothed bars drawn here. */
  readonly racks: Map<string, RackShape>;
  /** The belt pulleys drawn here. */
  readonly pulleys: Map<string, PulleyShape>;
  readonly worms: Map<string, WormShape>;
  /** Shapes that turn as they are extruded, with the length of one full turn: above zero as a right-hand screw. */
  readonly turns: Map<string, Len>;
  /** Where its plane lies, when the program says it. */
  readonly frame: PlaneFrame | undefined;
}

/** What a second gear, or a joint, has to know about a gear. Angles in radians. */
export interface GearShape {
  readonly center: Spot;
  readonly teeth: number;
  readonly module: Len;
  readonly pressure: number;
  /** Where the first tooth points. */
  readonly start: number;
  /** How far the teeth slant, above zero as a right-hand screw. */
  readonly helix: number;
  /** The outline is a hole, with the teeth of a ring round it. `start` is then where the first gap points. */
  readonly inside?: true;
  /** The worm it was drawn for; how high the axis of that lies above this sketch, and which way the wheel goes when the worm turns. */
  readonly worm?: { readonly name: string; readonly height: number; readonly way: 1 | -1 };
}

/** What its wheel has to know about a worm. Its thread stands at 0 deg in its sketch, and is right-handed. */
export interface WormShape {
  readonly center: Spot;
  readonly module: Len;
  readonly starts: number;
  /** Halfway up the thread. */
  readonly radius: Len;
}

/** What a belt, a second pulley or a joint has to know about a pulley. */
export interface PulleyShape {
  readonly center: Spot;
  readonly teeth: number;
}

const pitchRadius = (teeth: number): number => (teeth * GT2.pitch) / (2 * Math.PI);

/** What a joint has to know about a rack: its line `NAME_pitch` rolls on the gear. */
export interface RackShape {
  readonly module: Len;
  readonly pressure: number;
}

const SHAPES = OPS.filter((o) => o.group === 'shape').map((o) => o.name);
const SKETCH_WORDS = OPS.filter((o) => o.group === 'shape' || o.group === 'constraint').map((o) => o.name);

const isLiteral = (e: Len): boolean => /^-?[\d.]+(e-?\d+)? mm$/.test(e.text);
export const fmt = (n: number): string => {
  const v = Number(n.toPrecision(12));
  return String(Math.abs(v) < 1e-10 ? 0 : v);
};
const lit = (n: number): Len => ({ text: `${fmt(n)} mm`, num: n });
const paren = (e: Len): string => (/^[\w.]+( \w+)?$/.test(e.text) ? e.text : `(${e.text})`);

export function plus(a: Len, b: Len): Len {
  const num = a.num + b.num;
  if (isLiteral(a) && isLiteral(b)) return lit(num);
  if (isLiteral(a) && a.num === 0) return b;
  if (isLiteral(b) && b.num === 0) return a;
  if (isLiteral(b) && b.num < 0) return { text: `${a.text} - ${fmt(-b.num)} mm`, num };
  return { text: `${a.text} + ${b.text}`, num };
}
export function minus(a: Len, b: Len): Len {
  const num = a.num - b.num;
  if (isLiteral(a) && isLiteral(b)) return lit(num);
  if (isLiteral(b) && b.num === 0) return a;
  if (isLiteral(a) && a.num === 0) return { text: `-${paren(b)}`, num };
  return { text: `${a.text} - ${paren(b)}`, num };
}
export function half(a: Len): Len {
  return isLiteral(a) ? lit(a.num / 2) : { text: `${paren(a)} / 2`, num: a.num / 2 };
}
/** `r` times the cosine or sine of an angle written as text. */
function polar(r: Len, f: 'cos' | 'sin', angle: { text: string; num: number; constant: boolean }): Len {
  const k = f === 'cos' ? Math.cos(angle.num) : Math.sin(angle.num);
  if (angle.constant) {
    if (Math.abs(k) < 1e-12) return lit(0);
    if (isLiteral(r)) return lit(r.num * k);
    if (Math.abs(k - 1) < 1e-12) return r;
    if (Math.abs(k + 1) < 1e-12) return { text: `-${paren(r)}`, num: -r.num };
  }
  return { text: `${paren(r)} * ${f}(${angle.text})`, num: r.num * k };
}

export type Spot = readonly [Len, Len];

interface Side {
  readonly a: { readonly x: number; readonly y: number };
  readonly b: { readonly x: number; readonly y: number };
}

const round = (v: number): number => Number(v.toFixed(3));

/** True when two straight sides meet anywhere but at a shared end. */
function sidesClash(p: Side, q: Side): boolean {
  const eps = 1e-6;
  const dx = p.b.x - p.a.x;
  const dy = p.b.y - p.a.y;
  const len = Math.hypot(dx, dy);
  if (len < eps) return false;
  // q in the frame of p: u along it, v beside it.
  const local = (r: { x: number; y: number }) => ({ u: ((r.x - p.a.x) * dx + (r.y - p.a.y) * dy) / len, v: ((r.y - p.a.y) * dx - (r.x - p.a.x) * dy) / len });
  const c = local(q.a);
  const d = local(q.b);
  if (Math.abs(c.v) < eps && Math.abs(d.v) < eps) return Math.min(len, Math.max(c.u, d.u)) - Math.max(0, Math.min(c.u, d.u)) > eps;
  if (c.v * d.v > 0 && Math.min(Math.abs(c.v), Math.abs(d.v)) > eps) return false;
  const u = c.u + ((d.u - c.u) * c.v) / (c.v - d.v);
  if (u < -eps || u > len + eps) return false;
  const atEndOfP = u < eps || u > len - eps;
  const atEndOfQ = Math.abs(c.v) < eps || Math.abs(d.v) < eps;
  return !(atEndOfP && atEndOfQ);
}

/** An arc in a path: a place without a name is where it ends, as for a straight side. */
const PATH_ARC: OpSpec = { ...OP_BY_NAME.get('arc')!, args: OP_BY_NAME.get('arc')!.args.map((x) => ({ ...x, positional: x.name === 'to', required: x.name === 'to' })) };

/** What to do about a centre that is not as far from both ends: where these ends come together, and the centre that is nearest to the asked one. */
function arcAdvice(a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }): string {
  const at = (p: { x: number; y: number }): string => `(${fmt(Number(p.x.toFixed(3)) + 0)}, ${fmt(Number(p.y.toFixed(3)) + 0)})`;
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const t = (-(c.x - mid.x) * dy + (c.y - mid.y) * dx) / (dx * dx + dy * dy);
  const near = { x: mid.x - t * dy, y: mid.y + t * dx };
  return `This arc runs from ${at(a)} to ${at(b)}, and its center is ${at(c)}. ${Math.abs(Math.abs(dx) - Math.abs(dy)) < 1e-6 ? `A quarter circle between these ends has its center at ${at({ x: a.x, y: b.y })} or ${at({ x: b.x, y: a.y })}.` : `Between these ends the nearest center is ${at(near)}.`} An arc that rounds a corner starts one radius before the corner and ends one radius after it, on the other side. It is easier to leave the arc out, and round the edge afterwards with fillet.`;
}

export class SketchBuilder {
  readonly data: SketchData;
  private readonly used = new Set<string>();
  private counter = 0;
  private readonly at = new Map<Id, { x: number; y: number }>();

  constructor(
    private readonly c: Steps,
    id: Id,
    onFace: boolean,
    frame?: PlaneFrame,
  ) {
    this.data = { id, entities: [], extra: [], constraints: [], groups: new Map(), guesses: new Map(), sizes: new Map(), onFace, gears: new Map(), racks: new Map(), pulleys: new Map(), worms: new Map(), turns: new Map(), frame };
  }

  build(block: readonly Statement[]): void {
    for (const st of block) for (const n of st.name ? [st.name.name] : []) this.declared.add(n);
    for (const st of block) this.c.guard(() => this.statement(st));
  }

  private readonly declared = new Set<string>();

  private statement(st: Statement): void {
    const v = st.value;
    if (st.kind === 'param') this.c.fail('PARAM_PLACE', 'a param belongs at the top level, not inside a sketch', st.span);
    if (v.t !== 'call' || v.path.length !== 1) this.c.fail('NOT_A_SHAPE', 'expected a shape or a constraint, such as circle(...) or horizontal(...)', v.span, v.t === 'tuple' ? `A place is not a line of its own. Write it where it is used, such as path((0, 0), (30, 0), ...), or for a hole centre ${st.name?.name ?? 'spot'} = point((x, y)).` : 'A sketch holds only shapes and constraints. Put a calculated size above the sketch as a param, such as param inset = width / 2 - 5 mm.');
    const op = v.path[0]!.name;
    const spec = OP_BY_NAME.get(op);
    if (!spec || (spec.group !== 'shape' && spec.group !== 'constraint')) {
      const near = spec ? undefined : closest(op, SKETCH_WORDS);
      this.c.fail('UNKNOWN_SHAPE', spec ? `${op} is a step of its own and cannot be inside a sketch` : `there is no sketch shape or constraint called '${op}'`, v.path[0]!.span, near ? `Did you mean ${near}?` : spec ? 'Move it below the sketch block.' : `Shapes: ${SHAPES.join(', ')}.`);
    }
    const name = st.name?.name;
    if (name !== undefined && (this.used.has(name) || this.data.groups.has(name))) this.c.fail('DUPLICATE_NAME', `'${name}' is already used in this sketch`, st.name!.span, 'If this is a second try at the same shape, delete the first one. Otherwise give it another name.');
    const b = this.c.bind(v, spec);
    if (spec.group === 'shape') this.shape(op, name ?? this.fresh(op), b);
    else this.constraint(op, name, b);
  }

  private fresh(stem: string): string {
    for (;;) {
      const n = `${stem}${++this.counter}`;
      if (!this.used.has(n) && !this.declared.has(n)) return n;
    }
  }

  private take(id: Id, span?: SourceSpan): Id {
    if (this.used.has(id) || id === SKETCH_ORIGIN_ID) this.c.fail('DUPLICATE_NAME', `'${id}' is already used in this sketch`, span ?? this.c.here, 'Give one of the two shapes another name.');
    this.used.add(id);
    return id;
  }

  // ---------- points ----------

  private addPoint(id: Id, x: number, y: number, construction = false): Id {
    this.take(id);
    this.data.entities.push({ id, kind: 'point', x, y, ...(construction ? { construction: true } : {}) });
    this.at.set(id, { x, y });
    return id;
  }

  private add(constraint: SketchConstraintKind, id?: string, enabled = true, label?: { dx: number; dy: number }, size?: Value, labelled = false): void {
    let n = id;
    for (let i = this.data.constraints.length + 1; n === undefined; i++) {
      const t = `k${i}`;
      if (!this.used.has(t) && !this.declared.has(t)) n = t;
    }
    this.used.add(n);
    this.data.constraints.push({ id: n, enabled, constraint, ...(label ? { labelOffset: label } : {}) });
    if (size) this.data.sizes.set(n, { span: size.span, labelled });
  }

  private pinned(id: Id, [x, y]: Spot, construction = false): Id {
    this.addPoint(id, x.num, y.num, construction);
    this.add({ kind: 'fixed', point: { entity: id, point: 'self' }, at: { x: { expr: x.text }, y: { expr: y.text } } });
    return id;
  }

  /** The name of a gear or a pulley is the place of its middle, which may follow from the one it runs with. */
  private wheelAt(v: Value): Spot | undefined {
    if (v.t !== 'ref' || v.path.length > 2) return undefined;
    const from = v.path.length === 2 ? this.c.sketchData(v.path[0]!.name) : this.data;
    const name = v.path.at(-1)!.name;
    return (from?.gears.get(name) ?? from?.pulleys.get(name) ?? from?.worms.get(name))?.center;
  }

  spot(v: Value): Spot {
    const wheel = this.wheelAt(v);
    if (wheel) return wheel;
    if (v.t !== 'tuple' || v.items.length !== 2) this.c.fail('EXPECTED_POINT', 'expected a place such as (10 mm, 5 mm)', v.span);
    return [this.c.length(v.items[0]!), this.c.length(v.items[1]!)];
  }

  /** The id of a point: an existing one by name, or a new one held at a stated place. */
  private pointId(v: Value, newId: string): Id {
    if (v.t === 'tuple' || this.wheelAt(v)) return this.pinned(newId, this.spot(v));
    const s = this.pointSel(v);
    if (s.point === 'self') {
      if (s.entity === SKETCH_ORIGIN_ID) return this.pinned(newId, [lit(0), lit(0)]);
      return s.entity;
    }
    const e = this.data.entities.find((x) => x.id === s.entity)!;
    if (s.point === 'center' && (e.kind === 'circle' || e.kind === 'arc')) return e.center;
    if (e.kind === 'line' || e.kind === 'arc') return s.point === 'end' ? e.end : e.start;
    return this.c.fail('EXPECTED_POINT', 'this names no point', v.span);
  }

  private pointSel(v: Value): PointSel {
    if (v.t !== 'ref') this.c.fail('EXPECTED_POINT', 'expected the name of a point, or line.start, line.end, circle.center', v.span);
    const names = v.path.map((p) => p.name);
    if (names.length === 1 && names[0] === 'origin' && !this.used.has('origin')) return { entity: SKETCH_ORIGIN_ID, point: 'self' };
    const id = this.entityId(names[0]!, v.path[0]!.span);
    const e = this.data.entities.find((x) => x.id === id);
    if (names.length === 1) {
      if (e?.kind !== 'point') this.c.fail('EXPECTED_POINT', `'${names[0]}' is a ${e?.kind ?? 'shape'}, not a point`, v.span, e?.kind === 'circle' || e?.kind === 'arc' ? `Write ${names[0]}.center.` : e?.kind === 'line' ? `Write ${names[0]}.start or ${names[0]}.end.` : undefined);
      return { entity: id, point: 'self' };
    }
    const role = names[1] === 'centre' ? 'center' : names[1]!;
    if (names.length !== 2 || !['start', 'end', 'center', 'self'].includes(role)) this.c.fail('EXPECTED_POINT', `'${names.join('.')}' names no point`, v.span, 'Use .start, .end or .center.');
    if ((role === 'center' && e?.kind !== 'circle' && e?.kind !== 'arc' && !this.data.extra.some((x) => x.id === id && x.kind === 'ellipse')) || (role !== 'center' && role !== 'self' && e?.kind !== 'line' && e?.kind !== 'arc')) {
      this.c.fail('EXPECTED_POINT', `'${names[0]}' has no ${role}`, v.span);
    }
    return { entity: id, point: role as PointSel['point'] };
  }

  /** One entity by name. A shape of one curve answers to the shape's name. */
  private entityId(name: string, span: SourceSpan): Id {
    if (this.data.entities.some((e) => e.id === name) || this.data.extra.some((e) => e.id === name)) return name;
    const g = this.data.groups.get(name);
    if (g?.length === 1) return g[0]!;
    if (g) this.c.fail('SHAPE_NOT_CURVE', `'${name}' is a shape of ${g.length} curves; name one of them`, span, `Its curves: ${g.length > 12 ? `${g.slice(0, 12).join(', ')} and so on, to ${g.at(-1)}` : g.join(', ')}.`);
    const names = [...this.data.entities.map((e) => e.id), ...this.data.groups.keys()];
    const near = closest(name, names);
    return this.c.fail('UNKNOWN_NAME', `this sketch has nothing called '${name}' above this line`, span, near ? `Did you mean ${near}?` : undefined);
  }

  private curve(v: Value, kinds?: readonly string[]): Id {
    if (v.t !== 'ref') this.c.fail('EXPECTED_CURVE', 'expected the name of a curve of this sketch', v.span);
    const id = this.entityId(v.path.map((p) => p.name).join('_'), v.span);
    const kind = (this.data.entities.find((e) => e.id === id) ?? this.data.extra.find((e) => e.id === id))!.kind;
    const wanted = kinds ?? ['line', 'circle', 'arc', 'spline', 'ellipse', 'projectedEdge'];
    if (!wanted.includes(kind) && kind !== 'projectedEdge') this.c.fail('WRONG_CURVE', `'${id}' is a ${kind}; this needs a ${wanted.join(' or ')}`, v.span);
    return id;
  }

  // ---------- shapes ----------

  private line(id: Id, start: Id, end: Id, construction: boolean): Id {
    this.take(id);
    this.data.entities.push({ id, kind: 'line', start, end, ...(construction ? { construction: true } : {}) });
    return id;
  }
  private arc(id: Id, center: Id, start: Id, end: Id, construction: boolean): Id {
    this.take(id);
    this.data.entities.push({ id, kind: 'arc', center, start, end, ...(construction ? { construction: true } : {}) });
    return id;
  }

  private group(name: string, curves: Id[]): void {
    this.data.groups.set(name, curves);
  }

  private shape(op: string, name: string, b: Bound, centre?: Spot): void {
    const construction = b.flag('construction');
    const middle = (): Spot => centre ?? this.spot(b.need('center'));
    switch (op) {
      case 'point': {
        const at = b.get('at');
        const guess = b.get('guess');
        if (centre) this.pinned(name, centre, construction);
        else if (at) this.pinned(name, this.spot(at), construction);
        else if (guess) {
          const [x, y] = this.spot(guess);
          this.addPoint(name, x.num, y.num, construction);
          this.data.guesses.set(name, guess.span);
        } else this.c.fail('MISSING_SETTING', 'a point needs its place', b.span, 'Write point((10 mm, 5 mm)), or point(guess: (10, 5)) when constraints place it.');
        return;
      }
      case 'line': {
        const s = this.pointId(b.need('from'), `${name}_p1`);
        const e = this.pointId(b.need('to'), `${name}_p2`);
        if (s === e) this.c.fail('ZERO_LENGTH', 'the line starts and ends at one point', b.span);
        this.group(name, [this.line(name, s, e, construction)]);
        return;
      }
      case 'circle': {
        const c = centre ? this.pinned(`${name}_c`, centre) : this.pointId(b.need('center'), `${name}_c`);
        const d = b.get('diameter');
        const r = b.get('radius');
        const g = b.get('guess');
        if ((d ? 1 : 0) + (r ? 1 : 0) + (g ? 1 : 0) !== 1) this.c.fail('MISSING_SETTING', 'a circle needs a diameter or a radius (one of them)', b.span);
        const size = d ? half(this.c.positive(d, 'the diameter')) : r ? this.c.positive(r, 'the radius') : this.c.length(g!);
        this.take(name);
        this.data.entities.push({ id: name, kind: 'circle', center: c, radius: size.num, ...(construction ? { construction: true } : {}) });
        if (d) this.add({ kind: 'diameter', entity: name, value: this.c.scalar(d, 'length') }, undefined, true, undefined, d);
        else if (r) this.add({ kind: 'radius', entity: name, value: this.c.scalar(r, 'length') }, undefined, true, undefined, r);
        else this.data.guesses.set(name, g!.span);
        this.group(name, [name]);
        return;
      }
      case 'rect':
        this.rect(name, b, construction, centre);
        return;
      case 'slot': {
        const [cx, cy] = middle();
        const [w, h] = this.size(b.need('size'));
        const flat = w.num >= h.num;
        const r = half(flat ? h : w);
        const run = minus(half(flat ? w : h), r);
        if (!(run.num > 1e-9)) this.c.fail('BAD_SIZE', 'a slot must be longer than it is wide', b.need('size').span, 'Use circle for a round hole.');
        const P = (along: 1 | -1, side: 1 | -1 | 0): Spot => {
          const u = along === 1 ? run : minus(lit(0), run);
          const v = side === 0 ? lit(0) : side === 1 ? r : minus(lit(0), r);
          return flat ? [plus(cx, u), plus(cy, v)] : [plus(cx, minus(lit(0), v)), plus(cy, u)];
        };
        const p = [P(-1, -1), P(1, -1), P(1, 1), P(-1, 1)].map((q, i) => this.pinned(`${name}_p${i + 1}`, q));
        const c1 = this.pinned(`${name}_c1`, P(1, 0));
        const c2 = this.pinned(`${name}_c2`, P(-1, 0));
        this.group(name, [
          this.line(`${name}_1`, p[0]!, p[1]!, construction),
          this.arc(`${name}_2`, c1, p[1]!, p[2]!, construction),
          this.line(`${name}_3`, p[2]!, p[3]!, construction),
          this.arc(`${name}_4`, c2, p[3]!, p[0]!, construction),
        ]);
        return;
      }
      case 'arch': {
        const foot = this.spot(b.need('foot'));
        const top = this.spot(b.need('center'));
        const r = half(this.c.positive(b.need('width'), 'the width'));
        const [dx, dy] = [top[0].num - foot[0].num, top[1].num - foot[1].num];
        const up = Math.abs(dx) < 1e-9;
        if (up === Math.abs(dy) < 1e-9) this.c.fail('BAD_SIZE', up ? 'the foot and the center of an arch are the same place' : 'the center of an arch lies straight above, below or beside its foot', b.need('center').span, up ? 'center is the middle of the round end, not of the whole shape.' : 'Give the two the same x, or the same y.');
        // To the right of the way from the foot to the round end, and to the left of it.
        const sign = (up ? dy : -dx) > 0;
        const beside = ([x, y]: Spot, right: boolean): Spot => (up ? [right === sign ? plus(x, r) : minus(x, r), y] : [x, right === sign ? plus(y, r) : minus(y, r)]);
        const p = [beside(foot, false), beside(foot, true), beside(top, true), beside(top, false)].map((q, i) => this.pinned(`${name}_p${i + 1}`, q));
        const c = this.pinned(`${name}_c`, top);
        this.group(name, [
          this.line(`${name}_foot`, p[0]!, p[1]!, construction),
          this.line(`${name}_right`, p[1]!, p[2]!, construction),
          this.arc(`${name}_round`, c, p[2]!, p[3]!, construction),
          this.line(`${name}_left`, p[3]!, p[0]!, construction),
        ]);
        return;
      }
      case 'hull':
        this.hull(name, b, construction);
        return;
      case 'gear':
        this.gear(name, b);
        return;
      case 'rack':
        this.rack(name, b);
        return;
      case 'worm':
        this.worm(name, b);
        return;
      case 'pulley':
        this.pulley(name, b);
        return;
      case 'belt':
        this.belt(name, b);
        return;
      case 'polygon': {
        const [cx, cy] = middle();
        const n = this.c.count(b.need('sides'), 3, 200);
        const across = b.get('across');
        const dia = b.get('diameter');
        if (!across === !dia) this.c.fail('MISSING_SETTING', 'a polygon needs across or diameter (one of them)', b.span);
        const k = Math.cos(Math.PI / n);
        const base = half(this.c.positive((across ?? dia)!, across ? 'across' : 'the diameter'));
        const r: Len = across ? (isLiteral(base) ? lit(base.num / k) : { text: `${paren(base)} / cos(${fmt(180 / n)} deg)`, num: base.num / k }) : base;
        const rot = b.get('rotation');
        const pts = Array.from({ length: n }, (_, i) => this.around([cx, cy], r, i, n, rot)).map((q, i) => this.pinned(`${name}_p${i + 1}`, q));
        this.group(name, pts.map((p, i) => this.line(`${name}_${i + 1}`, p, pts[(i + 1) % n]!, construction)));
        return;
      }
      case 'path':
        this.path(name, b, construction);
        return;
      case 'arc': {
        if (b.get('to') || b.get('through') || b.get('turn')) this.c.fail('BAD_ARC', 'arc(to: ...) belongs inside path(...)', b.span, 'On its own, write arc(center, start, end).');
        const c = this.pointId(b.need('center'), `${name}_c`);
        const s = this.pointId(b.need('start'), `${name}_p1`);
        const e = this.pointId(b.need('end'), `${name}_p2`);
        this.group(name, [this.arc(name, c, s, e, construction)]);
        return;
      }
      case 'spline': {
        const pts = b.rest('points').map((v, i) => this.pointId(v, `${name}_p${i + 1}`));
        if (pts.length < 2) this.c.fail('MISSING_SETTING', 'a spline needs two or more points', b.span);
        this.take(name);
        this.data.entities.push({ id: name, kind: 'spline', controlPoints: pts, ...(construction ? { construction: true } : {}) });
        this.group(name, [name]);
        return;
      }
      case 'ellipse': {
        const c = this.pointId(b.need('center'), `${name}_c`);
        const [major, minor] = this.size(b.need('radii'));
        const rot = b.get('rotation');
        this.take(name);
        this.data.extra.push({ id: name, kind: 'ellipse', center: c, majorRadius: major.num, minorRadius: minor.num, rotation: rot ? this.c.angle(rot).num : 0, ...(construction ? { construction: true } : {}) });
        this.group(name, [name]);
        return;
      }
      case 'text': {
        const v = b.need('value');
        const font = b.get('font');
        const rot = b.get('rotation');
        const said = b.get('align');
        const align = said ? this.c.word(said, ['left', 'center', 'right'] as const) : 'left';
        const anchor = this.pointId(b.need('at'), `${name}_at`);
        this.take(name);
        this.data.extra.push({ id: name, kind: 'text', anchor, value: this.c.string(v), height: this.c.positive(b.need('height'), 'the height').num, font: font ? this.c.string(font) : 'Helvetiker', rotation: rot ? this.c.angle(rot).num : 0, ...(align === 'left' ? {} : { align }) });
        this.group(name, [name]);
        return;
      }
      case 'use_edge': {
        const { refs } = this.c.topo(b.need('edge'), 'edge');
        if (refs.length !== 1) this.c.fail('ONE_EDGE', 'use_edge takes one edge', b.need('edge').span);
        const start = this.pointId(b.need('start'), `${name}_p1`);
        const end = this.pointId(b.need('end'), `${name}_p2`);
        const range = b.get('range');
        const ends = range?.t === 'tuple' && range.items.length === 2 ? range.items.map((x) => this.c.number(x)) : undefined;
        this.take(name);
        this.data.extra.push({ id: name, kind: 'projectedEdge', source: refs[0]!, start, end, ...(ends ? { range: { start: ends[0]!, end: ends[1]! } } : {}), ...(construction ? { construction: true } : {}) });
        this.group(name, [name]);
        return;
      }
      case 'ring':
      case 'grid':
        this.copies(op, name, b);
        return;
    }
  }

  private size(v: Value): readonly [Len, Len] {
    if (v.t !== 'tuple' || v.items.length !== 2) this.c.fail('EXPECTED_SIZE', 'expected two sizes such as (40 mm, 20 mm)', v.span);
    return [this.c.positive(v.items[0]!, 'the first size'), this.c.positive(v.items[1]!, 'the second size')];
  }

  private rect(name: string, b: Bound, construction: boolean, centre?: Spot): void {
    const sizeValue = b.need('size');
    const [w, h] = this.size(sizeValue);
    const corner = b.get('corner');
    const center = b.get('center');
    if (!centre && !corner === !center) this.c.fail('MISSING_SETTING', 'a rect needs center or corner (one of them)', b.span);
    const mid = centre ?? (center ? this.spot(center) : undefined);
    const [x0, y0]: Spot = mid ? [minus(mid[0], half(w)), minus(mid[1], half(h))] : this.spot(corner!);
    const rounded = b.get('corner_radius');
    const names = ['bottom', 'right', 'top', 'left'].map((s) => `${name}_${s}`);
    if (!rounded) {
      // One held corner, level sides and two sizes: the form a person would draw, so the sizes stay editable in the sketch.
      const p = [this.pinned(`${name}_p1`, [x0, y0]), this.addPoint(`${name}_p2`, x0.num + w.num, y0.num), this.addPoint(`${name}_p3`, x0.num + w.num, y0.num + h.num), this.addPoint(`${name}_p4`, x0.num, y0.num + h.num)];
      const lines = names.map((n, i) => this.line(n, p[i]!, p[(i + 1) % 4]!, construction));
      const [across, up] = sizeValue.t === 'tuple' ? sizeValue.items : [];
      this.add({ kind: 'horizontal', line: lines[0]! });
      this.add({ kind: 'vertical', line: lines[1]! });
      this.add({ kind: 'horizontal', line: lines[2]! });
      this.add({ kind: 'vertical', line: lines[3]! });
      this.add({ kind: 'horizontalDistance', a: { entity: p[0]!, point: 'self' }, b: { entity: p[1]!, point: 'self' }, value: { expr: w.text } }, undefined, true, undefined, across);
      this.add({ kind: 'verticalDistance', a: { entity: p[1]!, point: 'self' }, b: { entity: p[2]!, point: 'self' }, value: { expr: h.text } }, undefined, true, undefined, up);
      this.group(name, lines);
      return;
    }
    const r = this.c.positive(rounded, 'the corner radius');
    if (2 * r.num >= Math.min(w.num, h.num) - 1e-9) this.c.fail('BAD_SIZE', `the corner radius ${fmt(r.num)} mm is too big for a ${fmt(w.num)} x ${fmt(h.num)} mm rect`, rounded.span, `It must be under ${fmt(Math.min(w.num, h.num) / 2)} mm. For round ends use slot.`);
    const xs = [x0, plus(x0, r), minus(plus(x0, w), r), plus(x0, w)] as const;
    const ys = [y0, plus(y0, r), minus(plus(y0, h), r), plus(y0, h)] as const;
    const P = (i: number, x: number, y: number): Id => this.pinned(`${name}_p${i}`, [xs[x]!, ys[y]!]);
    const p = [P(1, 1, 0), P(2, 2, 0), P(3, 3, 1), P(4, 3, 2), P(5, 2, 3), P(6, 1, 3), P(7, 0, 2), P(8, 0, 1)];
    const C = (i: number, x: number, y: number): Id => this.pinned(`${name}_c${i}`, [xs[x]!, ys[y]!]);
    const c = [C(1, 2, 1), C(2, 2, 2), C(3, 1, 2), C(4, 1, 1)];
    const out: Id[] = [];
    for (let i = 0; i < 4; i++) {
      out.push(this.line(names[i]!, p[2 * i]!, p[2 * i + 1]!, construction));
      out.push(this.arc(`${name}_corner${i + 1}`, c[i]!, p[2 * i + 1]!, p[(2 * i + 2) % 8]!, construction));
    }
    this.group(name, out);
  }

  private gear(name: string, b: Bound): void {
    const teeth = this.c.count(b.need('teeth'), 6, 300);
    const [meets, center, toward] = [b.get('meets'), b.get('center'), b.get('toward')];
    if (!meets === !center) this.c.fail('MISSING_SETTING', 'a gear needs center, or meets with the gear it runs with (one of them)', b.span);
    if (toward && !meets) this.c.fail('MISSING_SETTING', 'toward belongs to meets', toward.span);
    if (meets && b.get('start')) this.c.fail('MISSING_SETTING', 'start belongs to center: with meets, the teeth get their turn from the other gear', b.get('start')!.span, 'Leave start out.');
    const given = b.get('module');
    const drive = meets?.t === 'ref' ? this.c.worm(meets.path.map((p) => p.name), this.data) : undefined;
    if (drive) return this.wormWheel(name, teeth, drive, b);
    const other = meets ? this.gearNamed(meets) : undefined;
    if (!given && !other) this.c.fail('MISSING_SETTING', 'gear needs module (length): the size of the teeth', b.span, 'Such as module: 2 mm. A gear measures module * teeth across.');
    const m = given ? this.c.positive(given, 'the module') : other!.module;
    if (other && Math.abs(m.num - other.module.num) > 1e-9) this.c.fail('BAD_SIZE', `these gears cannot run together: their modules are ${fmt(m.num)} mm and ${fmt(other.module.num)} mm`, given!.span, 'Leave module out here: it is taken from the other gear.');
    const inside = b.flag('inside') ?? false;
    if (inside && other?.inside) this.c.fail('BAD_SIZE', 'both gears would have their teeth inside, and these can never meet', b.need('inside').span, 'Only the ring gets inside: true. The gear that runs in it is an ordinary gear.');
    if (other && (inside || other.inside) && (inside ? teeth <= other.teeth : teeth >= other.teeth)) this.c.fail('BAD_SIZE', `the ring needs more teeth than the gear that runs in it: ${inside ? teeth : other.teeth} against ${inside ? other.teeth : teeth}`, b.need('teeth').span, 'For planets round a sun, the ring has as many as the sun and twice a planet.');
    const slope = b.get('pressure');
    const pressure = slope ? this.c.angle(slope).num : (other?.pressure ?? (20 * Math.PI) / 180);
    if (other && Math.abs(pressure - other.pressure) > 1e-9) this.c.fail('BAD_SIZE', 'these gears cannot run together: the slope of their teeth differs', slope!.span);
    const times = (k: number): Len => (isLiteral(m) ? lit(m.num * k) : { text: `${paren(m)} * ${fmt(k)}`, num: m.num * k });
    const gap = b.get('play');
    const play = gap ? this.c.length(gap) : lit(0.2);
    if (play.num < 0 || play.num > m.num / 2) this.c.fail('BAD_SIZE', `the play must be between 0 and ${fmt(m.num / 2)} mm, half the module`, gap?.span ?? b.span, 'Such as play: 0.2 mm.');

    const turn = 2 * Math.PI;
    let at: Spot;
    let start: number;
    if (other) {
      const way = toward ? this.c.angle(toward).num : 0;
      const nested = inside || other.inside === true;
      const far = times((nested ? Math.abs(teeth - other.teeth) : teeth + other.teeth) / 2);
      const angle = { text: `${fmt((way * 180) / Math.PI)} deg`, num: way, constant: true };
      at = [plus(other.center[0], polar(far, 'cos', angle)), plus(other.center[1], polar(far, 'sin', angle))];
      // A gap of this gear faces a tooth of the other.
      start = way + Math.PI - (turn / teeth) * (0.5 - ((way - other.start) * other.teeth) / turn);
      // In a ring, a tooth of the one stands where the other has its gap, and both count the same way round. They touch on the far side of the smaller.
      const meet = inside ? way + Math.PI : way;
      if (nested) start = meet - ((meet - other.start) * other.teeth) / teeth;
    } else {
      at = this.spot(center!);
      const s = b.get('start');
      start = s ? this.c.angle(s).num : 0;
    }
    const slant = b.get('helix');
    if (slant && other) this.c.fail('MISSING_SETTING', 'helix belongs to center: with meets, the slant of the teeth comes from the other gear', slant.span, 'Leave helix out.');
    const helix = other ? (inside || other.inside ? other.helix : -other.helix) : slant ? this.c.angle(slant).num : 0;
    if (Math.abs(helix) > Math.PI / 4 + 1e-9) this.c.fail('BAD_SIZE', 'the teeth can slant 45 deg at most', slant!.span, 'Such as helix: 20 deg.');
    this.teeth(name, { center: at, teeth, module: m, pressure, start, helix, ...(inside ? { inside: true as const } : {}) }, play, b);
  }

  /** The outline of a gear that has its place. */
  private teeth(name: string, gear: GearShape, play: Len, b: Bound): void {
    const { center: at, teeth, module: m, pressure } = gear;
    const start = Math.atan2(Math.sin(gear.start), Math.cos(gear.start));
    const times = (k: number): Len => (isLiteral(m) ? lit(m.num * k) : { text: `${paren(m)} * ${fmt(k)}`, num: m.num * k });
    const turn = 2 * Math.PI;

    // Radii in modules. The flank is the involute of the base circle; below that circle it goes straight to the foot.
    const pitch = teeth / 2;
    const base = pitch * Math.cos(pressure);
    // A ring has its teeth where this outline has its gaps: there they are shorter, and the play makes this outline wider.
    const foot = pitch - (gear.inside ? 1 : 1.25);
    const tip = pitch + (gear.inside ? 1.25 : 1);
    const low = Math.max(base, foot);
    const inv = (r: number): number => {
      const c = Math.acos(Math.min(1, base / r));
      return Math.tan(c) - c;
    };
    /** Half the width of a tooth at a radius, as an angle, before the play. */
    const width = (r: number): number => Math.PI / (2 * teeth) + inv(pitch) - inv(r);
    const less = gear.inside ? -1 : 1;
    const thinner = (less * play.num) / (2 * m.num * teeth);
    if (width(tip) - thinner <= 0) this.c.fail('BAD_SIZE', `${teeth} teeth are too few: they would end in a point`, b.need('teeth').span, 'Use more teeth, or a smaller pressure angle.');
    const plain = isLiteral(play) && isLiteral(m);
    const flank = [0, 0.3, 0.65, 1].map((k) => low + (tip - low) * k);
    const place = (r: number, middle: number, side: 1 | -1): Spot => {
      const free = middle + side * width(Math.max(r, low));
      const num = free - side * thinner;
      const text = plain ? `${fmt((num * 180) / Math.PI)} deg` : `${fmt((free * 180) / Math.PI)} deg ${side * less === 1 ? '-' : '+'} ${paren(play)} / ${paren(times(2 * teeth))} * 1 rad`;
      const angle = { text, num, constant: plain };
      return [plus(at[0], polar(times(r), 'cos', angle)), plus(at[1], polar(times(r), 'sin', angle))];
    };
    const middle = this.pinned(`${name}_c`, at);
    let n = 0;
    const point = (s: Spot): Id => this.pinned(`${name}_p${++n}`, s);
    const curves: Id[] = [];
    const next = (): string => `${name}_${curves.length + 1}`;
    const around = Array.from({ length: teeth }, (_, i) => {
      const t = start + (turn * i) / teeth;
      const radii = low > foot + 1e-9 ? [foot, ...flank] : flank;
      return { up: radii.map((r) => point(place(r, t, -1))), down: [...radii].reverse().map((r) => point(place(r, t, 1))) };
    });
    around.forEach(({ up, down }, i) => {
      const side = (p: readonly Id[]): void => p.slice(1).forEach((q, k) => curves.push(this.line(next(), p[k]!, q, false)));
      side(up);
      curves.push(this.arc(next(), middle, up.at(-1)!, down[0]!, false));
      side(down);
      curves.push(this.arc(next(), middle, down.at(-1)!, around[(i + 1) % teeth]!.up[0]!, false));
    });
    this.group(name, curves);
    this.data.gears.set(name, { ...gear, start });
    if (Math.abs(gear.helix) > 1e-9) this.data.turns.set(name, times((Math.PI * teeth) / Math.tan(gear.helix)));
  }

  /** The wheel of a worm: beside the middle of its thread, with teeth that slant as the thread does and stand in its gaps. */
  private wormWheel(name: string, teeth: number, drive: NonNullable<ReturnType<Steps['worm']>>, b: Bound): void {
    const meets = b.need('meets');
    for (const k of ['module', 'pressure', 'helix', 'start'] as const) if (b.get(k)) this.c.fail('MISSING_SETTING', `${k} comes from the worm`, b.get(k)!.span, `Leave ${k} out.`);
    const { shape, frame, middle } = drive;
    if (middle === undefined) this.c.fail('MISSING_SETTING', `the worm '${drive.name}' has no length yet, and its wheel lies beside its middle`, meets.span, 'Extrude the sketch of the worm first, with distance:. Then draw the wheel below it.');
    const mine = this.data.frame;
    if (!frame || !mine) return this.c.fail('BAD_PLANE', 'the place of a worm and its wheel can be worked out only on XY, XZ, YZ or a plane(...) at an offset from these', meets.span, 'Draw both on such planes, not on a face.');
    const dot = (a: V3, c: V3): number => a[0] * c[0] + a[1] * c[1] + a[2] * c[2];
    const [w, n] = [mine.normal, frame.normal];
    if (Math.abs(dot(w, n)) > 1e-6) this.c.fail('BAD_PLANE', 'a worm and its wheel turn about axes at a right angle, and these two sketches look the same way', b.span, 'Draw the worm on YZ or XZ and its wheel on XY, or the other way round.');
    // The middle of the thread, as a place in this sketch and its height above it.
    const at = localToModel(frame, [shape.center[0].num, shape.center[1].num]).map((x, k) => x + n[k]! * middle - mine.origin[k]!) as unknown as V3;
    const spot = [dot(at, mine.xDir), dot(at, yDirOf(mine))] as const;
    const height = dot(at, w);
    // The wheel lies across the axis of the worm: on one side of it or the other.
    const along = Math.atan2(dot(n, yDirOf(mine)), dot(n, mine.xDir));
    const sides = [along + Math.PI / 2, along - Math.PI / 2].map((x) => Math.atan2(Math.sin(x), Math.cos(x)));
    const asked = b.get('toward');
    const way = asked ? sides.find((x) => Math.cos(x - this.c.angle(asked).num) > 1 - 1e-6) : sides.sort((x, y) => Math.cos(y) + Math.sin(y) - Math.cos(x) - Math.sin(x))[0];
    if (way === undefined) return this.c.fail('BAD_SIZE', 'the wheel can lie only across the axis of its worm', asked!.span, `Write toward: ${sides.map((x) => `${fmt(Math.round((x * 180) / Math.PI))} deg`).join(' or ')}.`);
    const m = shape.module.num;
    const pitch = (teeth * m) / 2;
    const apart = pitch + shape.radius.num;
    const middleOf = (s: number, k: 'cos' | 'sin'): Len => plus(lit(s), polar(lit(apart), k, { text: '', num: way, constant: true }));
    // From the wheel to the worm, in the model and in the sketch of the worm.
    const e = [0, 1, 2].map((k) => -Math.cos(way) * mine.xDir[k]! - Math.sin(way) * yDirOf(mine)[k]!) as unknown as V3;
    const side = dot([w[1] * e[2] - w[2] * e[1], w[2] * e[0] - w[0] * e[2], w[0] * e[1] - w[1] * e[0]], n) > 0 ? 1 : -1;
    const facing = Math.atan2(-dot(e, yDirOf(frame)), -dot(e, frame.xDir));
    // A thread of the worm stands here along its axis, from its middle; half a step further is a gap, and there goes a tooth.
    const thread = (m * shape.starts * facing) / 2 - middle;
    const helix = Math.atan((m * shape.starts) / (2 * shape.radius.num));
    const start = way + Math.PI + (side * (thread + (Math.PI * m) / 2)) / pitch - (height * Math.tan(helix)) / pitch;
    const main = (d: V3): number => ([...d].sort((x, y) => Math.abs(y) - Math.abs(x))[0]! < 0 ? -1 : 1);
    const gap = b.get('play');
    this.teeth(name, { center: [middleOf(spot[0], 'cos'), middleOf(spot[1], 'sin')], teeth, module: shape.module, pressure: (20 * Math.PI) / 180, start, helix, worm: { name: drive.name, height, way: side * main(w) * main(n) > 0 ? 1 : -1 } }, gap ? this.c.length(gap) : lit(0.2), b);
  }

  /** A worm, cut across: its thread is this outline, turned as it is extruded. */
  private worm(name: string, b: Bound): void {
    const m = this.c.positive(b.need('module'), 'the module');
    const at = this.spot(b.need('center'));
    const starts = b.get('starts') ? this.c.count(b.need('starts'), 1, 4) : 1;
    const times = (k: number): Len => (isLiteral(m) ? lit(m.num * k) : { text: `${paren(m)} * ${fmt(k)}`, num: m.num * k });
    const wide = b.get('diameter');
    const radius = wide ? half(this.c.positive(wide, 'the diameter')) : times(5);
    const q = radius.num / m.num;
    if (q < 3 || q > 15) this.c.fail('BAD_SIZE', `a worm of module ${fmt(m.num)} mm measures ${fmt(6 * m.num)} to ${fmt(30 * m.num)} mm across, halfway up its thread`, (wide ?? b.need('module')).span, `${fmt(10 * m.num)} mm is usual.`);
    const gap = b.get('play');
    const play = gap ? this.c.length(gap).num : 0.2;
    if (play < 0 || play > m.num / 2) this.c.fail('BAD_SIZE', `the play must be between 0 and ${fmt(m.num / 2)} mm, half the module`, gap?.span ?? b.span, 'Such as play: 0.2 mm.');
    // Along the axis the thread is a rack: its flanks are straight, 20 deg from upright. Across, half its width becomes an angle.
    const angle = (up: number): number => (2 * (Math.PI / 4 - up * Math.tan(Math.PI / 9) - play / (4 * m.num))) / starts;
    const spot = (up: number, t: number): Spot => {
      const [r, a] = [plus(radius, times(up)), { text: `${fmt((t * 180) / Math.PI)} deg`, num: t, constant: true }];
      return [plus(at[0], polar(r, 'cos', a)), plus(at[1], polar(r, 'sin', a))];
    };
    const middle = this.pinned(`${name}_c`, at);
    let n = 0;
    const point = (s: Spot): Id => this.pinned(`${name}_p${++n}`, s);
    const steps = Array.from({ length: 9 }, (_, i) => -1.25 + (2.25 * i) / 8);
    const threads = Array.from({ length: starts }, (_, i) => {
      const t = (2 * Math.PI * i) / starts;
      return { up: steps.map((h) => point(spot(h, t - angle(h)))), down: [...steps].reverse().map((h) => point(spot(h, t + angle(h)))) };
    });
    const curves: Id[] = [];
    const next = (): string => `${name}_${curves.length + 1}`;
    threads.forEach(({ up, down }, i) => {
      const flank = (p: readonly Id[]): void => p.slice(1).forEach((x, k) => curves.push(this.line(next(), p[k]!, x, false)));
      flank(up);
      curves.push(this.arc(next(), middle, up.at(-1)!, down[0]!, false));
      flank(down);
      curves.push(this.arc(next(), middle, down.at(-1)!, threads[(i + 1) % starts]!.up[0]!, false));
    });
    this.group(name, curves);
    this.data.worms.set(name, { center: at, module: m, starts, radius });
    this.data.turns.set(name, times(Math.PI * starts));
  }

  /** A straight bar with teeth, laid against the gear it runs with. */
  private rack(name: string, b: Bound): void {
    const teeth = this.c.count(b.need('teeth'), 2, 300);
    const gear = this.gearNamed(b.need('meets'));
    const m = gear.module;
    const times = (k: number): Len => (isLiteral(m) ? lit(m.num * k) : { text: `${paren(m)} * ${fmt(k)}`, num: m.num * k });
    const [toward, solid, gap] = [b.get('toward'), b.get('base'), b.get('play')];
    const way = toward ? this.c.angle(toward).num : 0;
    const base = solid ? this.c.positive(solid, 'the bar behind the teeth') : times(2);
    const play = gap ? this.c.length(gap) : lit(0.2);
    if (play.num < 0 || play.num > m.num / 2) this.c.fail('BAD_SIZE', `the play must be between 0 and ${fmt(m.num / 2)} mm, half the module`, gap?.span ?? b.span, 'Such as play: 0.2 mm.');
    const thinner: Len = isLiteral(play) ? lit(play.num / 4) : { text: `${paren(play)} / 4`, num: play.num / 4 };

    // In modules. A small gear has no round flank near its foot: there the teeth of the bar are shorter, or they would cut into it.
    const slope = Math.tan(gear.pressure);
    const tip = Math.min(1, (gear.teeth / 2) * Math.sin(gear.pressure) ** 2);
    const foot = 1.25;
    const half = (up: number): number => Math.PI / 4 - up * slope;
    if (half(tip) <= 0.05 || half(-foot) >= Math.PI / 2) this.c.fail('BAD_SIZE', 'the teeth of this gear are too steep for a rack', b.need('meets').span, 'Leave pressure out of the gear: 20 deg is usual.');
    // A gap faces a tooth of the gear. The bar lies with its middle as near to the gear as the teeth allow.
    const facing = (gear.teeth / 2) * (gear.start - way) + (teeth % 2 === 0 ? 0 : Math.PI / 2);
    const middle = facing - Math.PI * Math.round(facing / Math.PI);

    const out = { text: `${fmt((way * 180) / Math.PI)} deg`, num: way, constant: true };
    const along = { text: `${fmt((way * 180) / Math.PI + 90)} deg`, num: way + Math.PI / 2, constant: true };
    const at = (s: Len, far: Len): Spot => [plus(plus(gear.center[0], polar(far, 'cos', out)), polar(s, 'cos', along)), plus(plus(gear.center[1], polar(far, 'sin', out)), polar(s, 'sin', along))];
    const pitch = gear.teeth / 2;
    const [near, low] = [times(pitch - tip), times(pitch + foot)];
    let n = 0;
    const point = (s: Len, far: Len): Id => this.pinned(`${name}_p${++n}`, at(s, far));
    const [first, last] = [middle - (teeth * Math.PI) / 2, middle + (teeth * Math.PI) / 2];
    const p = [point(times(first), low)];
    for (let i = 0; i < teeth; i++) {
      const c = first + (i + 0.5) * Math.PI;
      p.push(point(plus(times(c - half(-foot)), thinner), low), point(plus(times(c - half(tip)), thinner), near), point(minus(times(c + half(tip)), thinner), near), point(minus(times(c + half(-foot)), thinner), low));
    }
    p.push(point(times(last), low));
    const curves = p.slice(1).map((q, i) => this.line(`${name}_${i + 1}`, p[i]!, q, false));
    const back = [point(times(last), plus(low, base)), point(times(first), plus(low, base))] as const;
    curves.push(this.line(`${name}_end`, p.at(-1)!, back[0], false), this.line(`${name}_back`, back[0], back[1], false), this.line(`${name}_start`, back[1], p[0]!, false));
    this.line(`${name}_pitch`, point(times(first), times(pitch)), point(times(last), times(pitch)), true);
    this.group(name, curves);
    this.data.racks.set(name, { module: m, pressure: gear.pressure });
  }

  /** A pulley for a GT2 belt: a round outline with a groove for each tooth of the belt. */
  private pulley(name: string, b: Bound): void {
    const teeth = this.c.count(b.need('teeth'), 10, 300);
    const [meets, center, toward, loop] = [b.get('meets'), b.get('center'), b.get('toward'), b.get('belt')];
    if (!meets === !center) this.c.fail('MISSING_SETTING', 'a pulley needs center, or meets with the pulley it shares a belt with (one of them)', b.span, meets && center ? 'Leave center out: meets and belt give it its place. If this one must stay where it is, draw it first with center, and the other one with meets.' : 'Draw the first one with center: (0, 0), and the second with meets: and belt:.');
    if (!meets !== !loop) this.c.fail('MISSING_SETTING', loop ? 'belt belongs to meets: with center, the place is already given' : 'with meets, a pulley needs belt (length): how long the closed belt is. It says how far apart the two are', (loop ?? meets)!.span, loop ? 'Leave belt out, or give meets in place of center.' : 'Such as belt: 200 mm.');
    if (toward && !meets) this.c.fail('MISSING_SETTING', 'toward belongs to meets', toward.span);
    const pitch = pitchRadius(teeth);
    const at = meets ? this.besidePulley(this.pulleyNamed(meets), pitch, loop!, toward) : this.spot(center!);

    const rim = pitch - GT2.under;
    const spot = (r: number, angle: number): Spot => [plus(at[0], lit(r * Math.cos(angle))), plus(at[1], lit(r * Math.sin(angle)))];
    const middle = this.pinned(`${name}_c`, at);
    // The round foot of a groove, its straight walls, and its mouth, a little wider so that a tooth finds its way in.
    const [foot, mouth, deep, wall] = [0.6, 0.7, 0.8, 0.15];
    let n = 0;
    const point = (s: Spot): Id => this.pinned(`${name}_p${++n}`, s);
    const grooves = Array.from({ length: teeth }, (_, i) => {
      const t = (2 * Math.PI * i) / teeth;
      const lip = Math.asin(mouth / rim);
      const beside = (side: number, down: number): Spot => spot(Math.hypot(rim - down, side), t + Math.atan2(side, rim - down));
      return { from: point(spot(rim, t - lip)), first: [point(beside(-foot, wall)), point(beside(-foot, deep - foot))], c: point(spot(rim - deep + foot, t)), last: [point(beside(foot, deep - foot)), point(beside(foot, wall))], to: point(spot(rim, t + lip)) } as const;
    });
    const curves: Id[] = [];
    const next = (): string => `${name}_${curves.length + 1}`;
    grooves.forEach((g, i) => {
      curves.push(this.line(next(), g.from, g.first[0]!, false));
      curves.push(this.line(next(), g.first[0]!, g.first[1]!, false));
      curves.push(this.arc(next(), g.c, g.last[0]!, g.first[1]!, false));
      curves.push(this.line(next(), g.last[0]!, g.last[1]!, false));
      curves.push(this.line(next(), g.last[1]!, g.to, false));
      curves.push(this.arc(next(), middle, g.to, grooves[(i + 1) % teeth]!.from, false));
    });
    this.group(name, curves);
    this.data.pulleys.set(name, { center: at, teeth });
  }

  /** The middle of a second pulley: as far from the first as a belt of this length asks. */
  private besidePulley(other: PulleyShape, pitch: number, loop: Value, toward: Value | undefined): Spot {
    const long = this.c.positive(loop, 'the length of the belt').num;
    const first = pitchRadius(other.teeth);
    const teeth = long / GT2.pitch;
    if (Math.abs(teeth - Math.round(teeth)) > 1e-6) this.c.fail('BAD_SIZE', `a closed GT2 belt has whole teeth of 2 mm, and ${fmt(long)} mm is ${fmt(round(teeth))} teeth`, loop.span, `Such as belt: ${2 * Math.round(teeth)} mm.`);
    let [near, far] = [first + pitch + 2 * GT2.over, long];
    const least = beltLength(first, pitch, near);
    if (long < least) this.c.fail('BAD_SIZE', `a belt of ${fmt(long)} mm is too short: these two pulleys would touch`, loop.span, `It must be ${2 * Math.ceil(least / 2)} mm or longer.`);
    for (let i = 0; i < 60; i++) {
      const mid = (near + far) / 2;
      if (beltLength(first, pitch, mid) < long) near = mid;
      else far = mid;
    }
    const way = toward ? this.c.angle(toward).num : 0;
    const angle = { text: `${fmt((way * 180) / Math.PI)} deg`, num: way, constant: true };
    return [plus(other.center[0], polar(lit(near), 'cos', angle)), plus(other.center[1], polar(lit(near), 'sin', angle))];
  }

  /** A closed belt round two pulleys: a flat band that lies on their teeth. */
  private belt(name: string, b: Bound): void {
    const [p, q] = [this.pulleyNamed(b.need('from')), this.pulleyNamed(b.need('to'))];
    const [dx, dy] = [q.center[0].num - p.center[0].num, q.center[1].num - p.center[1].num];
    const apart = Math.hypot(dx, dy);
    const [one, two] = [pitchRadius(p.teeth), pitchRadius(q.teeth)];
    if (apart < one + two + 2 * GT2.over) this.c.fail('BAD_SIZE', `these two pulleys are ${fmt(round(apart))} mm apart, and they need more than ${fmt(round(one + two + 2 * GT2.over))} mm`, b.span, 'Draw the second one with meets: and belt: and it gets its place from the length of the belt.');
    const way = Math.atan2(dy, dx);
    const open = Math.acos((one - two) / apart);
    const curves: Id[] = [];
    const [c, d] = [this.pinned(`${name}_c1`, p.center), this.pinned(`${name}_c2`, q.center)];
    for (const [side, off] of [['out', GT2.over], ['in', -GT2.under]] as const) {
      const on = (at: Spot, r: number, angle: number, k: number): Id => this.pinned(`${name}_${side}_p${k}`, [plus(at[0], lit((r + off) * Math.cos(angle))), plus(at[1], lit((r + off) * Math.sin(angle)))]);
      const [a1, a2] = [on(p.center, one, way + open, 1), on(p.center, one, way - open, 2)];
      const [b1, b2] = [on(q.center, two, way - open, 3), on(q.center, two, way + open, 4)];
      curves.push(this.arc(`${name}_${side}_1`, c, a1, a2, false), this.line(`${name}_${side}_2`, a2, b1, false), this.arc(`${name}_${side}_3`, d, b1, b2, false), this.line(`${name}_${side}_4`, b2, a1, false));
    }
    this.group(name, curves);
    const long = beltLength(one, two, apart);
    const whole = GT2.pitch * Math.round(long / GT2.pitch);
    if (Math.abs(long - whole) > 0.25) this.c.warn('BELT_LENGTH', `the belt '${name}' is ${fmt(round(long))} mm round, and a closed GT2 belt has whole teeth of 2 mm`, b.span, `Draw the second pulley with meets: and belt: ${whole} mm in place of center, and it gets the right distance. Belts of 200, 280 and 400 mm are easy to find.`);
  }

  /** A pulley of this sketch, or of an earlier one: pulley or sketch.pulley. */
  private pulleyNamed(v: Value): PulleyShape {
    const path = v.t === 'ref' ? v.path.map((p) => p.name) : [];
    const from = path.length === 2 ? this.c.sketchData(path[0]!) : path.length === 1 ? this.data : undefined;
    const found = from?.pulleys.get(path.at(-1)!) ?? (path.length === 1 ? this.c.only(path[0]!, 'pulleys') : undefined);
    const known = this.c.drawnNames('pulleys');
    return found ?? this.c.fail('UNKNOWN_NAME', path.length > 0 ? `'${path.join('.')}' is not a pulley` : 'expected the name of a pulley', v.span, `Name the sketch and the pulley in it, such as motor_sketch.small.${known.length > 0 ? ` Pulleys so far: ${known.join(', ')}.` : ''}`);
  }

  /** A gear of this sketch, or of an earlier one: gear or sketch.gear. */
  private gearNamed(v: Value): GearShape {
    const path = v.t === 'ref' ? v.path.map((p) => p.name) : [];
    const from = path.length === 2 ? this.c.sketchData(path[0]!) : path.length === 1 ? this.data : undefined;
    const found = from?.gears.get(path.at(-1)!) ?? (path.length === 1 ? this.c.only(path[0]!, 'gears') : undefined);
    return found ?? this.c.fail('UNKNOWN_NAME', `${path.length > 0 ? `'${path.join('.')}' is not a gear` : 'expected the name of a gear'}`, v.span, `Name the sketch and the gear in it, such as meets: small_sketch.pinion.${this.c.drawnNames('gears').length > 0 ? ` Gears so far: ${this.c.drawnNames('gears').join(', ')}.` : ''}`);
  }

  private hull(name: string, b: Bound, construction: boolean): void {
    const items = b.rest('circles');
    if (items.length < 2) this.c.fail('MISSING_SETTING', 'a hull needs two or more circles', b.span, 'Such as hull(circle(center: (0, 0), diameter: 60 mm), circle(center: (130, 0), diameter: 40 mm)).');
    const rounds = items.map((v) => {
      if (v.t !== 'call' || v.path[0]!.name !== 'circle') this.c.fail('EXPECTED_SHAPE', 'a hull goes round circles', v.span, 'Write circle(center: (x, y), diameter: d). A corner is a small circle.');
      const c = this.c.bind(v, OP_BY_NAME.get('circle')!);
      const d = c.get('diameter');
      const r = c.get('radius');
      if (!d === !r) this.c.fail('MISSING_SETTING', 'each circle of a hull needs a diameter or a radius (one of them)', v.span);
      return { center: this.spot(c.need('center')), radius: d ? half(this.c.positive(d, 'the diameter')) : this.c.positive(r!, 'the radius') };
    });
    const waist = b.get('waist');
    if (waist && rounds.length !== 2) this.c.fail('BAD_SIZE', 'a waist lies between two circles, and this hull has more', waist.span, 'Leave waist out, or make a hull for each pair and join their extrudes.');
    const hull = hullOf(rounds, waist ? this.c.positive(waist, 'the waist') : undefined);
    if ('wrong' in hull) this.c.fail('BAD_SIZE', hull.wrong, b.span, hull.hint);
    const centres = new Map<number, Id>();
    let n = 0;
    let waists = 0;
    const known: { at: Spot; id: Id }[] = [];
    // Neighbouring curves share the point where they meet.
    const corner = (at: Spot): Id => {
      const same = known.find((k) => Math.hypot(k.at[0].num - at[0].num, k.at[1].num - at[1].num) < 1e-9);
      if (same) return same.id;
      const id = this.pinned(`${name}_p${++n}`, at);
      known.push({ at, id });
      return id;
    };
    this.group(name, hull.curves.map((c, i) => {
      const id = `${name}_${i + 1}`;
      if (c.kind === 'line') return this.line(id, corner(c.from), corner(c.to), construction);
      let centre: Id;
      if (typeof c.on === 'number') {
        centre = centres.get(c.on) ?? this.pinned(`${name}_c${c.on + 1}`, rounds[c.on]!.center);
        centres.set(c.on, centre);
      } else centre = this.pinned(`${name}_w${++waists}`, c.on);
      return this.arc(id, centre, corner(c.from), corner(c.to), construction);
    }));
  }

  private around([cx, cy]: Spot, r: Len, i: number, n: number, start: Value | undefined): Spot {
    const s = start ? this.c.angle(start) : { text: '0 deg', num: 0, constant: true };
    const step = (360 * i) / n;
    const num = s.num + (step * Math.PI) / 180;
    const text = s.constant ? `${fmt((num * 180) / Math.PI)} deg` : i === 0 ? s.text : `${s.text} + ${fmt(step)} deg`;
    const ang = { text, num, constant: s.constant };
    return [plus(cx, polar(r, 'cos', ang)), plus(cy, polar(r, 'sin', ang))];
  }

  /** How far a copied shape reaches along x and y, or nothing when that is not plain from its settings. */
  private extent(kind: string, inner: Bound): readonly [number, number] {
    if (kind === 'circle') {
      const d = inner.get('diameter');
      return d ? [this.c.length(d).num, this.c.length(d).num] : [0, 0];
    }
    const size = kind === 'rect' || kind === 'slot' ? inner.get('size') : undefined;
    if (size?.t !== 'tuple' || size.items.length !== 2 || inner.get('rotation')) return [0, 0];
    return [this.c.length(size.items[0]!).num, this.c.length(size.items[1]!).num];
  }

  private copies(op: string, name: string, b: Bound): void {
    const shape = b.need('shape');
    const kind = shape.t === 'call' && shape.path.length === 1 ? shape.path[0]!.name : '';
    if (shape.t !== 'call' || !['circle', 'point', 'rect', 'polygon', 'slot'].includes(kind)) this.c.fail('BAD_COPY', 'copies can be made of circle, point, rect, polygon or slot', shape.span);
    const inner = this.c.bind(shape, OP_BY_NAME.get(kind)!, ['center', 'at']);
    // (0, 0) says nothing more than no place at all. Any other place would be lost, so it is an error.
    const place = inner.get('center') ?? inner.get('at') ?? inner.get('guess');
    if (inner.get('corner') || (place && this.spot(place).some((x) => !isLiteral(x) || Math.abs(x.num) > 1e-9))) this.c.fail('BAD_COPY', `leave out the place of the ${kind}: the ${op} places each copy`, shape.span, undefined, place && !inner.get('corner') && b.get('center') ? { edits: [this.c.without(shape, place)], says: `the ${kind} in '${name}' had a place of its own, which was removed: the ${op} places each copy` } : undefined);
    const [cx, cy] = this.spot(b.need('center'));
    const spots: Spot[] = [];
    if (op === 'ring') {
      const n = this.c.count(b.need('count'), 1, 500);
      const r = half(this.c.positive(b.need('diameter'), 'the diameter'));
      for (let i = 0; i < n; i++) spots.push(this.around([cx, cy], r, i, n, b.get('start')));
    } else {
      const count = b.need('count');
      const spacing = b.need('spacing');
      if (count.t !== 'tuple' || count.items.length !== 2) this.c.fail('EXPECTED_SIZE', 'count is (along x, along y), such as (3, 2)', count.span);
      const nx = this.c.count(count.items[0]!, 1, 200);
      const ny = this.c.count(count.items[1]!, 1, 200);
      if (spacing.t !== 'tuple' || spacing.items.length !== 2) this.c.fail('EXPECTED_SIZE', 'spacing is (along x, along y), such as (20 mm, 15 mm)', spacing.span);
      // One row has no spacing across it, so 0 is right there.
      const step = (v: Value, n: number, what: string): Len => (n === 1 ? this.c.length(v) : this.c.positive(v, what));
      const dx = step(spacing.items[0]!, nx, 'the spacing along x');
      const dy = step(spacing.items[1]!, ny, 'the spacing along y');
      const [w, h] = this.extent(kind, inner);
      const [tightX, tightY] = [nx > 1 && dx.num < w + 1e-9, ny > 1 && dy.num < h + 1e-9];
      if (tightX || tightY) {
        const [axis, size, gap] = tightX ? ['x', w, dx.num] : ['y', h, dy.num];
        const other = tightX ? h : w;
        const turned = other < gap && (tightX ? ny : nx) === 1;
        this.c.warn('COPIES_OVERLAP', `the copies in '${name}' run into each other: each is ${fmt(size as number)} mm long along ${axis}, and the next one is only ${fmt(gap as number)} mm further`, spacing.span, turned ? `Leave the copy as it is, and change only the row: write ${tightX ? `count: (1, ${nx}), spacing: (0, ${fmt(gap as number)} mm)` : `count: (${ny}, 1), spacing: (${fmt(gap as number)} mm, 0)`}.` : `Make the spacing along ${axis} more than ${fmt(size as number)} mm, or the shape smaller.`);
      }
      const times = (d: Len, k: number): Len => (k === 0 ? lit(0) : isLiteral(d) ? lit(d.num * k) : { text: `${paren(d)} * ${k < 0 ? `(${fmt(k)})` : fmt(k)}`, num: d.num * k });
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) spots.push([plus(cx, times(dx, i - (nx - 1) / 2)), plus(cy, times(dy, j - (ny - 1) / 2))]);
    }
    const all: Id[] = [];
    spots.forEach((s, i) => {
      const n = `${name}_${i + 1}`;
      this.shape(kind, n, inner, s);
      all.push(...(this.data.groups.get(n) ?? [n]));
    });
    this.group(name, all);
  }

  private path(name: string, b: Bound, construction: boolean): void {
    const items = b.rest('points');
    const closedValue = b.get('closed');
    const closed = closedValue ? this.c.bool(closedValue) : true;
    const first = items[0];
    if (!first || first.t === 'call') this.c.fail('BAD_PATH', 'a path starts with a point (x, y)', first?.span ?? b.span);
    let n = 0;
    let c = 0;
    const p0 = this.pointId(first, `${name}_p${++n}`);
    let from = p0;
    /** The way the path was going at the end of the last side. */
    let going: { x: number; y: number } | undefined;
    const curves: Id[] = [];
    const next = (): string => `${name}_${curves.length + 1}`;
    const start = this.at.get(p0)!;
    const end = (v: Value, isLast: boolean): Id => {
      // A last point on top of the first closes the path; it is not a new corner.
      if (closed && isLast && v.t === 'tuple') {
        const [x, y] = this.spot(v);
        if (Math.hypot(x.num - start.x, y.num - start.y) < 1e-6) return p0;
      }
      return this.pointId(v, `${name}_p${++n}`);
    };
    items.slice(1).forEach((item, i) => {
      const last = i === items.length - 2;
      if (item.t !== 'call') {
        const to = end(item, last);
        const [P, Q] = [this.at.get(from)!, this.at.get(to)!];
        if (to === from || Math.hypot(P.x - Q.x, P.y - Q.y) < 1e-6) this.c.fail('ZERO_LENGTH', 'two points of the path in a row are the same', item.span, 'Remove one of them. A path closes itself.');
        curves.push(this.line(next(), from, to, construction));
        going = { x: Q.x - P.x, y: Q.y - P.y };
        from = to;
        return;
      }
      if (item.path[0]!.name !== 'arc') this.c.fail('BAD_PATH', 'a path is made of points (x, y) and arc(...)', item.span);
      const arc = this.c.bind(item, PATH_ARC);
      const to = end(arc.need('to'), last);
      const A = this.at.get(from)!;
      const B = this.at.get(to)!;
      const centre = arc.get('center');
      const through = arc.get('through');
      if (!centre === !through) this.c.fail('BAD_ARC', 'an arc in a path needs center or through (one of them)', item.span);
      let ccw = true;
      let cid: Id;
      if (centre) {
        const turn = arc.get('turn');
        ccw = !turn || this.c.word(turn, ['ccw', 'cw']) === 'ccw';
        cid = this.pointId(centre, `${name}_c${++c}`);
        const C = this.at.get(cid)!;
        const r1 = Math.hypot(A.x - C.x, A.y - C.y);
        const r2 = Math.hypot(B.x - C.x, B.y - C.y);
        if (Math.abs(r1 - r2) > 1e-6) this.c.fail('BAD_ARC', `the center is ${fmt(Number(r1.toFixed(4)))} mm from the start of the arc and ${fmt(Number(r2.toFixed(4)))} mm from its end; the two must be equal`, item.span, arcAdvice(A, B, C));
        const along = (p: { x: number; y: number }): { x: number; y: number } => (ccw ? { x: C.y - p.y, y: p.x - C.x } : { x: p.y - C.y, y: C.x - p.x });
        const out = along(A);
        if (going && going.x * out.x + going.y * out.y < -0.999 * Math.hypot(going.x, going.y) * Math.hypot(out.x, out.y)) {
          const other = ccw ? 'cw' : 'ccw';
          this.c.warn('ARC_TURNS_BACK', `this arc starts back along the side before it, so the path '${name}' runs over itself`, item.span, `Write turn: ${other} here: the path then goes on smoothly.`);
        }
        going = along(B);
      } else {
        const [tx, ty] = this.spot(through!);
        const d = 2 * (A.x * (ty.num - B.y) + tx.num * (B.y - A.y) + B.x * (A.y - ty.num));
        if (Math.abs(d) < 1e-9) this.c.fail('BAD_ARC', 'the three points of the arc are on one line', item.span);
        const q = (p: { x: number; y: number }): number => p.x * p.x + p.y * p.y;
        const T = { x: tx.num, y: ty.num };
        const C = { x: (q(A) * (T.y - B.y) + q(T) * (B.y - A.y) + q(B) * (A.y - T.y)) / d, y: (q(A) * (B.x - T.x) + q(T) * (A.x - B.x) + q(B) * (T.x - A.x)) / d };
        ccw = (T.x - A.x) * (B.y - A.y) - (T.y - A.y) * (B.x - A.x) > 0;
        cid = this.addPoint(`${name}_c${++c}`, C.x, C.y);
        const t = this.pinned(`${name}_t${c}`, [tx, ty], true);
        const id = next();
        curves.push(this.arc(id, cid, ccw ? from : to, ccw ? to : from, construction));
        this.add({ kind: 'pointOnCurve', point: { entity: t, point: 'self' }, curve: id });
        going = undefined;
        from = to;
        return;
      }
      curves.push(this.arc(next(), cid, ccw ? from : to, ccw ? to : from, construction));
      from = to;
    });
    if (closed && from !== p0) curves.push(this.line(next(), from, p0, construction));
    if (curves.length === 0) this.c.fail('BAD_PATH', 'a path needs two or more points', b.span);
    this.checkCrossing(name, curves, b);
    this.group(name, curves);
  }

  /** A path that runs back over itself or crosses itself makes regions nobody asked for. It is built, with a warning. */
  private checkCrossing(name: string, curves: readonly Id[], b: Bound): void {
    const sides = curves.flatMap((id) => {
      const e = this.data.entities.find((x) => x.id === id);
      return e?.kind === 'line' ? [{ id, a: this.at.get(e.start)!, b: this.at.get(e.end)! }] : [];
    });
    for (let i = 0; i < sides.length; i++) {
      for (let j = i + 1; j < sides.length; j++) {
        if (!sidesClash(sides[i]!, sides[j]!)) continue;
        this.c.warn('PATH_CROSSES', `sides '${sides[i]!.id}' and '${sides[j]!.id}' of the path '${name}' cross or lie on top of each other, so the outline is not one simple loop`, b.span, `Its corners are ${sides.map((s) => `(${fmt(round(s.a.x))}, ${fmt(round(s.a.y))})`).join(' ')}. Go once around the outside of the shape, from corner to corner, without going back over a side. A bent bar is easier as rectangles: one rect for each straight part, each extruded and joined to the one before with join.`);
        return;
      }
    }
  }

  // ---------- constraints ----------

  private constraint(op: string, id: string | undefined, b: Bound): void {
    const label = b.get('label');
    const off = label?.t === 'tuple' && label.items.length === 2 ? { dx: this.c.number(label.items[0]!), dy: this.c.number(label.items[1]!) } : undefined;
    const done = (k: SketchConstraintKind): void => this.add(k, id !== undefined ? this.checked(id) : undefined, !b.flag('reference'), off, b.get('value'), true);
    const len = (n: string): ScalarInput => this.c.scalar(b.need(n), 'length');
    switch (op) {
      case 'horizontal':
      case 'vertical':
        return done({ kind: op, line: this.curve(b.need('line'), ['line']) });
      case 'parallel':
      case 'perpendicular':
      case 'collinear':
        return done({ kind: op, a: this.curve(b.need('a'), ['line']), b: this.curve(b.need('b'), ['line']) });
      case 'tangent':
      case 'equal':
        return done({ kind: op, a: this.curve(b.need('a')), b: this.curve(b.need('b')) });
      case 'concentric':
        return done({ kind: op, a: this.curve(b.need('a'), ['circle', 'arc']), b: this.curve(b.need('b'), ['circle', 'arc']) });
      case 'coincident':
        return done({ kind: op, a: this.pointSel(b.need('a')), b: this.pointSel(b.need('b')) });
      case 'midpoint':
        return done({ kind: op, point: this.pointSel(b.need('point')), line: this.curve(b.need('line'), ['line']) });
      case 'symmetric': {
        const about = b.need('about');
        return done({ kind: op, a: this.pointSel(b.need('a')), b: this.pointSel(b.need('b')), about: this.isCurve(about) ? this.curve(about, ['line']) : this.pointSel(about) });
      }
      case 'on_curve':
        return done({ kind: 'pointOnCurve', point: this.pointSel(b.need('point')), curve: this.curve(b.need('curve')) });
      case 'fixed': {
        const at = b.get('at');
        const point = this.pointSel(b.need('point'));
        if (!at) return done({ kind: 'fixed', point });
        const [x, y] = this.spot(at);
        return done({ kind: 'fixed', point, at: { x: { expr: x.text }, y: { expr: y.text } } });
      }
      case 'distance': {
        const av = b.need('a');
        const bv = b.need('b');
        const value = len('value');
        if (this.isCurve(av) && this.isCurve(bv)) return done({ kind: 'distanceBetweenLines', a: this.curve(av, ['line']), b: this.curve(bv, ['line']), value });
        if (this.isCurve(bv)) return done({ kind: 'distanceToLine', a: this.pointSel(av), line: this.curve(bv, ['line']), value });
        if (this.isCurve(av)) return done({ kind: 'distanceToLine', a: this.pointSel(bv), line: this.curve(av, ['line']), value });
        return done({ kind: 'distance', a: this.pointSel(av), b: this.pointSel(bv), value });
      }
      case 'distance_x':
      case 'distance_y':
        return done({ kind: op === 'distance_x' ? 'horizontalDistance' : 'verticalDistance', a: this.pointSel(b.need('a')), b: this.pointSel(b.need('b')), value: len('value') });
      case 'angle':
        return done({ kind: 'angle', a: this.curve(b.need('a'), ['line']), b: this.curve(b.need('b'), ['line']), value: this.c.scalar(b.need('value'), 'angle') });
      case 'radius':
      case 'diameter':
        return done({ kind: op, entity: this.curve(b.need('curve'), ['circle', 'arc']), value: len('value') });
      case 'offset':
        return done({
          kind: 'offset',
          pairs: b.rest('pairs').map((p) => {
            if (p.t !== 'list' || p.items.length !== 3) return this.c.fail('BAD_PAIR', 'each pair is [original, copy, side]', p.span);
            return { original: this.curve(p.items[0]!), copy: this.curve(p.items[1]!), side: this.c.number(p.items[2]!) < 0 ? -1 : 1 };
          }),
          value: len('distance'),
        });
    }
  }

  private checked(id: string): string {
    if (this.used.has(id)) this.c.fail('DUPLICATE_NAME', `'${id}' is already used in this sketch`, this.c.here);
    return id;
  }

  private isCurve(v: Value): boolean {
    if (v.t !== 'ref' || v.path.length !== 1) return false;
    const id = v.path[0]!.name;
    return this.data.entities.some((e) => e.id === id && e.kind !== 'point') || this.data.groups.has(id);
  }
}

// ---------- profiles ----------

/** The closed regions of a sketch as it is stored now. Null when its curves cannot be read. */
export function regionsOf(s: { readonly entities: readonly SketchEntity[]; readonly extraEntities?: readonly ExtraSketchEntity[] }): ProfileAnalysis | null {
  const points: Record<string, { x: number; y: number }> = {};
  const radii: Record<string, number> = {};
  const extra = s.extraEntities ?? [];
  for (const e of s.entities) if (e.kind === 'point') points[e.id] = { x: e.x, y: e.y };
  for (const e of s.entities) {
    if (e.kind === 'circle') radii[e.id] = e.radius;
    if (e.kind === 'arc' && points[e.center] && points[e.start]) radii[e.id] = Math.hypot(points[e.start]!.x - points[e.center]!.x, points[e.start]!.y - points[e.center]!.y);
  }
  const ellipses: Record<string, { majorRadius: number; minorRadius: number; rotation: number }> = {};
  const solver: FlatEntity[] = [...(s.entities as readonly FlatEntity[])];
  for (const e of extra) {
    if (e.kind === 'ellipse') {
      ellipses[e.id] = { majorRadius: e.majorRadius, minorRadius: e.minorRadius, rotation: e.rotation };
      solver.push(e);
    } else if (e.kind === 'projectedEdge') solver.push({ id: e.id, kind: 'line', start: e.start, end: e.end, ...(e.construction ? { construction: true } : {}) });
  }
  try {
    const texts = extra.flatMap((e) => (e.kind === 'text' && points[e.anchor] ? textCurves(e, points[e.anchor]!) : []));
    return detectProfiles([...curvesFromSolved(solver, points, radii), ...texts], ellipsesFromSolved(solver, points, ellipses));
  } catch {
    return null;
  }
}

/** The regions a sketch means when no region is named: its material. A shape inside a shape is a hole, and one inside a hole is material again. */
export function materialRegions(regions: readonly DetectedRegion[]): DetectedRegion[] {
  const loop = (ids: readonly string[]): string => [...ids].sort().join(',');
  const parent = new Map<string, DetectedRegion>();
  for (const r of regions) for (const h of r.holes) parent.set(loop(h.entities), r);
  const depth = (r: DetectedRegion, seen = 0): number => {
    const p = parent.get(loop(r.outer.entities));
    return p && p !== r && seen < 100 ? 1 + depth(p, seen + 1) : 0;
  };
  return regions.filter((r) => depth(r) % 2 === 0);
}

export const keyOfRegion = (r: { readonly outer: readonly string[]; readonly holes: readonly (readonly string[])[] }): string => regionKey(r.outer, r.holes);
