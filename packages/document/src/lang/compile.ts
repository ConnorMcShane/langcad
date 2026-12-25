// The CAD language compiler (ADR-019): program text to the feature history the engine builds (a ModelDocument), with errors that
// say what is wrong, where, and what to write instead. It checks everything that can be known without geometry. What needs
// geometry (does the fillet fit, does the cut touch) is reported by the build, against the same source positions.
//
// It is deterministic, runs nothing from the text, and always goes on after an error, so one pass reports every problem.

import { COLOURS, MATERIALS } from '../data/materials';
import { wrapUnknownKind } from '../schema/migrate';
import { ANGLE, DIMENSIONLESS, ExpressionError, LENGTH, dimEquals, evaluateSource, formatDimension, parameterNameRefusal, referencedNames, type Dimension, type Value as Num } from '../expr';
import { frameOnFace } from '../regen/face-plane';
import type { PlaneFrame } from '../contracts/kernel';
import { offsetFrame, ORIGIN_FRAMES, yDirOf } from '../regen/frames';
import { partGroups, partNamed, searchParts } from '../data/part-library';
import { MOTORS, motorNamed, standardSizes, type ScrewHead, type StandardPartKind } from '../data/standard-parts';
import { createsBody, writesBody } from '../graph/graph';
import { FACINGS } from '../schema/kinds/standard-part';
import { edgeKeyFromFaces } from '../provenance/provenance';
import { emptyDocument } from '../samples/block-part';
import { kindProblems } from '../schema/kinds';
import type { AxisRef, BodyRecord, Configuration, ExtrudeDirection, ExtrudeExtent, ExtrudeFeature, Feature, Id, ModelDocument, OriginPlane, Parameter, PlaceFeature, PlaneRef, ProfileRef, ScalarInput, SketchFeature, SketchImportSource, SweepPath, TopoRef, TopoSelect, TopoType } from '../schema/types';
import { COMMON_ARGS, OP_BY_NAME, OPS, OTHER_NAMES, SAME_STEP, closest, editDistance, type ArgSpec, type OpSpec } from './catalog';
import type { Joint, JointAxis } from './joints';
import type { DetectedRegion } from '../sketch/profiles';
import { SketchBuilder, fmt, materialRegions, regionsOf, type GearShape, type PulleyShape, type WormShape, type RackShape } from './sketch';
import { parseProgram, type Diag, type Fix, type Program, type SourceSpan, type Statement, type Value, quoteName } from './syntax';

/** A length as the document stores it, and its value now (mm). */
export interface Len {
  readonly text: string;
  readonly num: number;
}

export interface CompileOptions {
  /** The document's id. It is not part of the language: two files may hold the same program. */
  readonly id?: Id;
}

export interface Compiled {
  /** The feature history. Present even with errors (the steps that compiled), so a report can show how far it got. */
  readonly document: ModelDocument;
  readonly diagnostics: readonly Diag[];
  readonly ok: boolean;
  readonly program: Program;
  /** Feature id to its statement. */
  readonly steps: ReadonlyMap<Id, Statement>;
  readonly params: ReadonlyMap<string, Statement>;
  /** What the finished part must measure, as the program says it (expect). The build report compares them with the part. */
  readonly expected: readonly Expected[];
  /** How the bodies move together. */
  readonly joints: readonly Joint[];
  /** Where the exploded view draws a body, from its own place (mm), when the program says it (explode). */
  readonly exploded: ReadonlyMap<Id, { readonly by: readonly [number, number, number]; readonly span: SourceSpan }>;
  /** The material and the colour of a body, when the program says it (look). The colour is '#rrggbb'. */
  readonly looks: ReadonlyMap<Id, { readonly material?: string; readonly color?: string; readonly span: SourceSpan }>;
  /** Sizes and notes that were added to the drawings, in the order of the text. */
  readonly sheet: readonly SheetMark[];
  /** Statements that make no step: they only name a face, an edge or a body for later use. */
  readonly names: readonly Statement[];
  /** Per sketch, the points and circles whose place is a guess, with where it stands in the text. A `raw` sketch is not listed. */
  readonly guesses: ReadonlyMap<Id, ReadonlyMap<Id, SourceSpan>>;
}

export type SheetView = 'front' | 'top' | 'right';

/** Something added to the drawing of a part. Places are in mm of the part, from the lower left corner of the view. */
export interface SheetMark {
  readonly body: Id;
  readonly view: SheetView;
  /** Where a size begins. A note has none. */
  readonly from?: readonly [number, number];
  /** Where a size ends, or what a note points at. */
  readonly to: readonly [number, number];
  /** Where the number or the words stand. */
  readonly at: readonly [number, number];
  readonly text?: string;
  readonly span: SourceSpan;
}

/** One expectation. Lengths are in mm. */
export interface Expected {
  readonly span: SourceSpan;
  readonly size?: readonly [number, number, number];
  readonly hole?: number;
  readonly at?: readonly [number, number, number];
}

/** The shapes that a joint, or a shape that runs with them, asks for by name. */
interface Drawn {
  readonly gears: GearShape;
  readonly racks: RackShape;
  readonly pulleys: PulleyShape;
  readonly worms: WormShape;
}

interface StepBase {
  readonly id: Id;
  readonly name: string;
  readonly suppressed: boolean;
  readonly comment?: string;
}

/** The number without a unit in a sum such as `depth / 2 + 45`: it is nearly always what is wrong. */
function unitHint(text: string): string {
  if (/\b(a?tan|a?sin|a?cos)\(/.test(text) && /[+-]/.test(text)) return 'An angle has a unit, and what sin, cos and tan give has none. angle / 1 rad is the plain number: tan(a) - a / 1 rad.';
  const bare = /(?:^|[+-])\s*(\d+(?:\.\d+)?)\s*(?=$|[+)-])/.exec(text)?.[1];
  return `${bare === undefined ? 'Give every number that is added to a length its unit, such as 3 mm.' : `Write ${bare} mm in place of ${bare}.`} A param has its unit already.`;
}

export class CompileFailure extends Error {
  constructor(readonly diag: Diag | null) {
    super(diag?.message ?? 'depends on a step with an error');
  }
}

/** The settings of one call, checked against the catalogue. */
export interface Bound {
  readonly span: SourceSpan;
  get(name: string): Value | undefined;
  need(name: string): Value;
  rest(name: string): readonly Value[];
  flag(name: string): boolean;
}

type Way = readonly [number, number, number];
/** The ways a face can look, as seen by someone in front of the part. The build report uses the same words. */
const LOOKS: Readonly<Record<string, Way>> = { front: [0, -1, 0], back: [0, 1, 0], left: [-1, 0, 0], right: [1, 0, 0], up: [0, 0, 1], down: [0, 0, -1] };
const LEVEL = 1e-6;

const CONSTRAINT_ARGS: readonly ArgSpec[] = [
  { name: 'reference', type: 'true', doc: 'measured only, not enforced' },
  { name: 'label', type: '(dx, dy)', doc: 'where its size is written' },
];

const REPEAT_IN_SKETCH = 'A pattern repeats steps that changed a body. To repeat a shape or a point, draw it repeated in the sketch: spots = ring(point(), center: (0, 0), diameter: 40 mm, count: 6), or grid(circle(diameter: 4 mm), center: (0, 0), count: (2, 2), spacing: (30 mm, 20 mm)).';
const ORIGINS: readonly string[] = ['XY', 'YZ', 'XZ'];
const NO_PRINT = { type: 'face', geom: 'unknown', centroid: [0, 0, 0] } as const;
const DIRECTIONS: Readonly<Record<string, readonly [number, number, number]>> = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1], '+X': [1, 0, 0], '+Y': [0, 1, 0], '+Z': [0, 0, 1], '-X': [-1, 0, 0], '-Y': [0, -1, 0], '-Z': [0, 0, -1] };

/** "mounting_holes" to "Mounting holes": the name a step shows when the program gives no title. */
export function titleOf(id: string): string {
  const words = id.replace(/_+/g, ' ').trim();
  return words === '' ? id : words[0]!.toUpperCase() + words.slice(1);
}

/** The body each feature of a history wrote or made: what a feature's name means where a body is expected. */
export function bodyMap(features: readonly Feature[]): Map<Id, Id> {
  const out = new Map<Id, Id>();
  for (const f of features) {
    const b = createsBody(f) ? f.id : writesBody(f);
    if (b !== undefined) out.set(f.id, b);
  }
  return out;
}

export class Compiler {
  readonly diags: Diag[] = [];
  readonly features: Feature[] = [];
  readonly env = new Map<string, Num>();
  readonly guesses = new Map<Id, ReadonlyMap<Id, SourceSpan>>();
  readonly steps = new Map<Id, Statement>();
  readonly params = new Map<string, Statement>();
  private readonly parameters: Parameter[] = [];
  private readonly bodies = new Map<Id, Id>();
  private readonly sketches = new Map<Id, SketchBuilder['data']>();
  /** Names for a face, an edge or a list of them, so that a program can say `lid = plate.top` once and use it often. */
  private readonly selections = new Map<string, Value>();
  /** The names of the sketch block being read. */
  private local: ReadonlySet<string> = new Set();
  /** The statements that only give a name. */
  readonly names: Statement[] = [];
  readonly expected: Expected[] = [];
  readonly joints: Joint[] = [];
  readonly exploded = new Map<Id, { readonly by: readonly [number, number, number]; readonly span: SourceSpan }>();
  /** Names whose step has an error. A step that uses one is left out silently: one mistake gives one error. */
  private readonly broken = new Set<string>();
  readonly looks = new Map<Id, { readonly material?: string; readonly color?: string; readonly span: SourceSpan }>();
  readonly sheet: SheetMark[] = [];
  private readonly shown = new Map<Id, { name?: string; visible?: boolean }>();
  private readonly configurations: Configuration[] = [{ id: 'default', name: 'Default', parameterOverrides: {}, suppressionOverrides: {} }];
  private active = 'default';
  private rollback: Id | null = null;
  private modelName = 'Untitled part';
  private units: ModelDocument['displayLengthUnit'] = 'mm';
  /** The statements as they were understood: a size without the word param is a param. */
  all: readonly Statement[] = [];
  here: SourceSpan = { start: 0, end: 0 };

  // ---------- errors ----------

  fail(code: string, message: string, span: SourceSpan, hint?: string, fix?: Fix): never {
    throw new CompileFailure({ severity: 'error', code, message, span, ...(hint ? { hint } : {}), ...(fix ? { fix } : {}) });
  }

  /** A finding that does not stop the build. */
  warn(code: string, message: string, span: SourceSpan, hint?: string): void {
    this.diags.push({ severity: 'warning', code, message, span, ...(hint ? { hint } : {}) });
  }

  sketchData(id: string): SketchBuilder['data'] | undefined {
    return this.sketches.get(id);
  }

  /** The gear or the pulley drawn in a sketch, or in the sketch of a step, when there is only one: `meets: pinion` where pinion is the extrude. */
  only<K extends keyof Drawn>(name: string, kind: K): Drawn[K] | undefined {
    const step = this.features.find((f) => f.id === name);
    const all = [...(this.sketches.get(step?.kind === 'extrude' ? step.profiles[0]?.sketchId ?? name : name)?.[kind].values() ?? [])];
    return all.length === 1 ? (all[0] as Drawn[K]) : undefined;
  }

  drawnNames(kind: keyof Drawn): string[] {
    return [...this.sketches.values()].flatMap((s) => [...s[kind].keys()].map((g) => `${s.id}.${g}`));
  }

  /** The program's own words for a value. */
  words(span: SourceSpan): string {
    return this.source.slice(span.start, span.end);
  }

  /** Takes one setting out of a call, with its comma. */
  without(call: Extract<Value, { t: 'call' }>, value: Value): { span: SourceSpan; text: string } {
    const i = call.args.findIndex((x) => x.value.span.start === value.span.start && x.value.span.end === value.span.end);
    const from = (k: number): number => (call.args[k]!.name ?? call.args[k]!.value).span.start;
    return { span: i > 0 ? { start: call.args[i - 1]!.value.span.end, end: value.span.end } : { start: from(0), end: call.args.length > 1 ? from(1) : value.span.end }, text: '' };
  }

  /** The fix for a misspelt name: one letter off one known name, and off no other. Another digit is another thing. */
  misspelt(name: string, options: Iterable<string>, span: SourceSpan): Fix | undefined {
    const near = [...new Set(options)].filter((o) => o !== name && Math.min(o.length, name.length) >= 4 && o.replace(/\D/g, '') === name.replace(/\D/g, '') && editDistance(name.toLowerCase(), o.toLowerCase()) <= 1);
    return near.length === 1 && this.words(span) === name ? { edits: [{ span, text: near[0]! }], says: `'${name}' was read as '${near[0]!}'` } : undefined;
  }

  private errorCount(): number {
    return this.diags.filter((d) => d.severity === 'error').length;
  }

  guard(run: () => void): boolean {
    try {
      run();
      return true;
    } catch (err) {
      if (!(err instanceof CompileFailure)) throw err;
      if (err.diag) this.diags.push(err.diag);
      return false;
    }
  }

  // ---------- settings ----------

  bind(call: Extract<Value, { t: 'call' }>, spec: OpSpec, optional: readonly string[] = []): Bound {
    const extra = spec.group === 'constraint' ? CONSTRAINT_ARGS : ['create', 'modify', 'repeat', 'body', 'reference', 'sketch'].includes(spec.group) ? COMMON_ARGS : [];
    const known = [...spec.args, ...extra];
    const values = new Map<string, Value>();
    const rest: Value[] = [];
    const slots = spec.args.filter((x) => x.positional);
    let next = 0;
    for (const given of call.args) {
      const arg = { ...given, value: this.plain(given.value) };
      let name: string;
      if (arg.name) {
        name = arg.name.name;
        const slot = known.find((x) => x.name === name);
        if (!slot) {
          const near = closest(name, known.map((x) => x.name));
          this.fail('UNKNOWN_SETTING', `${spec.name} has no setting '${name}'`, arg.name.span, `${near ? `Did you mean ${near}? ` : ''}Its settings: ${known.map((x) => x.name).join(', ')}.`, this.misspelt(name, known.map((x) => x.name), arg.name.span));
        }
        if (slot.rest) {
          rest.push(...(arg.value.t === 'list' ? arg.value.items : [arg.value]));
          continue;
        }
      } else {
        const slot = slots[next];
        if (!slot && spec.name === 'edges') this.fail('EXTRA_VALUE', 'edges takes one body, step or face', arg.value.span, 'The one edge where two faces meet is edge(FACE_A, FACE_B), without edges( ) around it.', call.args.length === 2 && call.args.every((x) => !x.name && this.isFace(x.value)) ? { edits: [{ span: call.path[0]!.span, text: 'edge' }], says: 'edges(FACE, FACE) was read as edge(FACE, FACE), the edge where the two meet' } : undefined);
        if (!slot) this.fail('EXTRA_VALUE', `${spec.name} does not take ${slots.length === 0 ? 'a value without a name' : `more than ${slots.length} value${slots.length === 1 ? '' : 's'} without a name`}`, arg.value.span, `Name it. Settings: ${known.map((x) => x.name).join(', ')}.`);
        if (slot.rest) {
          rest.push(...(arg.value.t === 'list' && spec.group === 'body' ? arg.value.items : [arg.value]));
          continue;
        }
        next++;
        name = slot.name;
      }
      if (values.has(name)) this.fail('DUPLICATE_SETTING', `${name} is given twice`, arg.value.span, undefined, this.words(arg.value.span).replace(/\s/g, '') === this.words(values.get(name)!.span).replace(/\s/g, '') ? { edits: [this.without(call, arg.value)], says: `${name} was given twice with the same value, and one was removed` } : undefined);
      values.set(name, arg.value);
    }
    for (const x of spec.args) {
      if (x.required && !optional.includes(x.name) && !(x.rest ? rest.length > 0 : values.has(x.name))) {
        this.fail('MISSING_SETTING', `${spec.name} needs ${x.name} (${x.type}): ${x.doc}`, call.span, spec.example ? `Example: ${spec.example.split('\n')[0]}` : undefined);
      }
    }
    return {
      span: call.span,
      get: (n) => values.get(n),
      need: (n) => values.get(n) ?? this.fail('MISSING_SETTING', `${spec.name} needs ${n}`, call.span),
      rest: () => rest,
      flag: (n) => {
        const v = values.get(n);
        return v !== undefined && this.bool(v);
      },
    };
  }

  /** A name for a selection stands for what it names. */
  private plain(v: Value): Value {
    if (v.t === 'list') return { ...v, items: v.items.map((x) => this.plain(x)) };
    if (v.t !== 'ref' && v.t !== 'call') return v;
    const head = v.path[0]!;
    // Inside a sketch its own names come first.
    const named = this.local.has(head.name) ? undefined : this.selections.get(head.name);
    if (v.t === 'ref' && v.path.length === 1) return named ?? v;
    const path = named?.t === 'ref' && named.path.length === 1 && v.path.length > 1 ? [{ ...head, name: named.path[0]!.name }, ...v.path.slice(1)] : v.path;
    // side(NAME) names a curve of the sketch, never a selection.
    return v.t === 'ref' ? { ...v, path } : { ...v, path, args: v.path.length > 1 ? v.args : v.args.map((x) => ({ ...x, value: this.plain(x.value) })) };
  }

  /** A selection as text. It is kept with the model, so a second name is written as the step it stands for. */
  private written(v: Value): string {
    const text = this.source.slice(v.span.start, v.span.end).replace(/\s+/g, ' ');
    if (![...text.matchAll(/[A-Za-z_]\w*/g)].some((m) => this.selections.has(m[0]))) return text;
    const show = (x: Value): string => {
      if (x.t === 'expr') return x.text;
      if (x.t === 'str') return JSON.stringify(x.value);
      if (x.t === 'list') return `[${x.items.map(show).join(', ')}]`;
      if (x.t === 'tuple') return `(${x.items.map(show).join(', ')})`;
      const path = x.path.map((p) => quoteName(p.name)).join('.');
      return x.t === 'ref' ? path : `${path}(${x.args.map((y) => `${y.name ? `${y.name.name}: ` : ''}${show(y.value)}`).join(', ')})`;
    };
    return show(v);
  }

  /** Exactly one of these settings. The error says whether one is missing or one is too many. */
  oneOf(b: Bound, what: string, names: readonly string[], hint?: string): void {
    const given = names.filter((n) => b.get(n) && !(b.get(n)!.t === 'ref' && !this.isOn(b.get(n)!)));
    if (given.length === 1) return;
    const list = names.map((n) => (n === 'through' ? 'through: true' : n)).join(' or ');
    if (given.length === 0) this.fail('MISSING_SETTING', `${what} needs ${list} (one of them)`, b.span, hint);
    this.fail('ONE_METHOD', `${what} takes only one of ${list}, and this gives ${given.join(' and ')}`, b.span, `Keep one, and remove ${given.length === 2 ? 'the other' : 'the others'}.`);
  }

  private isOn(v: Value): boolean {
    return !(v.t === 'ref' && v.path.length === 1 && v.path[0]!.name === 'false');
  }

  // ---------- plain values ----------

  private textOf(v: Value): string {
    if (v.t === 'expr') return v.text;
    if (v.t === 'ref' && v.path.length === 1) return v.path[0]!.name;
    if (v.t === 'ref' && v.path.length === 2 && this.sketches.has(v.path[0]!.name)) this.fail('NOT_A_VALUE', 'a size cannot be read from a sketch', v.span, 'Put the size in a param and use the param in both places.');
    return this.fail('EXPECTED_VALUE', 'expected a number or an expression', v.span);
  }

  private quantity(v: Value, dim: Dimension, what: 'length' | 'angle' | 'number'): Len & { constant: boolean } {
    let text = this.textOf(v);
    try {
      const names = referencedNames(text);
      for (const n of names) if (this.broken.has(`$${n}`)) throw new CompileFailure(null);
      let r = evaluateSource(text, this.env);
      if (r.kind !== 'num') this.fail('EXPECTED_VALUE', `expected a ${what}, and this is true or false`, v.span);
      // A bare number is millimetres or degrees. It is stored with its unit, so it reads the same everywhere.
      if (dimEquals(r.dim, DIMENSIONLESS) && what !== 'number') {
        const unit = what === 'length' ? 'mm' : 'deg';
        text = /^-?\s*[\d.]+(e[+-]?\d+)?$/i.test(text) ? `${text} ${unit}` : `(${text}) * 1 ${unit}`;
        r = evaluateSource(text, this.env) as Extract<Num, { kind: 'num' }>;
      }
      if (!dimEquals(r.dim, dim)) this.fail('WRONG_UNIT', `expected a ${what}, and '${text}' is a ${formatDimension(r.dim)}`, v.span, what === 'number' ? 'Leave the unit out.' : undefined);
      return { text, num: r.value, constant: names.size === 0 };
    } catch (err) {
      if (!(err instanceof ExpressionError)) throw err;
      const span = err.span ? { start: v.span.start + err.span.start, end: Math.min(v.span.end, v.span.start + err.span.end) } : v.span;
      const name = err.code === 'UNKNOWN_IDENTIFIER' ? /'(.+)'/.exec(err.message)?.[1] : undefined;
      if (name !== undefined) {
        const near = closest(name, this.env.keys());
        const isStep = this.features.some((f) => f.id === name);
        this.fail('UNKNOWN_NAME', isStep ? `'${name}' is a step, not a size` : `there is no param '${name}'`, span, near ? `Did you mean ${near}?` : `Add it above: param ${name} = 10 mm`, isStep ? undefined : this.misspelt(name, this.env.keys(), span));
      }
      return this.fail(err.code, err.message, span, err.code === 'UNIT_MISMATCH' ? unitHint(text) : undefined);
    }
  }

  length = (v: Value): Len => this.quantity(v, LENGTH, 'length');
  angle = (v: Value): Len & { constant: boolean } => this.quantity(v, ANGLE, 'angle');
  number = (v: Value): number => this.quantity(v, DIMENSIONLESS, 'number').num;

  positive(v: Value, what: string): Len {
    const r = this.length(v);
    if (!(r.num > 0)) this.fail('NOT_POSITIVE', `${what} is ${fmt(r.num)} mm, and it must be above zero`, v.span);
    return r;
  }

  scalar(v: Value, what: 'length' | 'angle' | 'number'): ScalarInput {
    return { expr: this.quantity(v, what === 'length' ? LENGTH : what === 'angle' ? ANGLE : DIMENSIONLESS, what).text };
  }

  /** A size that must be above zero. The build checks it again, because a param can change. */
  private size(v: Value, what: string): ScalarInput {
    return { expr: this.positive(v, what).text };
  }

  count(v: Value, min: number, max: number): number {
    const n = this.number(v);
    if (!Number.isInteger(n) || n < min || n > max) this.fail('BAD_COUNT', `expected a whole number from ${min} to ${max}, and this is ${fmt(n)}`, v.span);
    return n;
  }

  string(v: Value): string {
    return v.t === 'str' ? v.value : this.fail('EXPECTED_TEXT', 'expected text in quotes', v.span);
  }

  bool(v: Value): boolean {
    const w = v.t === 'ref' && v.path.length === 1 ? v.path[0]!.name : '';
    if (w !== 'true' && w !== 'false') this.fail('EXPECTED_BOOL', 'expected true or false', v.span);
    return w === 'true';
  }

  word<T extends string>(v: Value, options: readonly T[]): T {
    const w = v.t === 'str' ? v.value : v.t === 'ref' && v.path.length === 1 ? v.path[0]!.name : '';
    const hit = options.find((o) => o === w);
    return hit ?? this.fail('BAD_WORD', `expected ${options.join(' or ')}`, v.span);
  }

  // ---------- names of steps ----------

  private step(name: string, span: SourceSpan, wanted: string): Feature {
    const f = this.features.find((x) => x.id === name);
    if (f) return f;
    if (this.broken.has(name)) throw new CompileFailure(null);
    const own = this.all.find((s) => s.name?.name === name);
    if (own && own.span.start <= span.start && span.end <= own.span.end) this.fail('USED_BEFORE', `'${name}' uses itself`, span, 'A step can only use the steps above it. To change a body, give this step another name.');
    // A shape is often taken for a step: the cut it is meant for is mostly not needed, since an inner shape is a hole already.
    const inside = [...this.sketches.values()].find((s) => s.groups.has(name));
    if (inside) this.fail('SHAPE_NOT_STEP', `'${name}' is a shape inside the sketch '${inside.id}', and here ${wanted} is needed`, span, `Use the whole sketch: ${inside.id}. A shape that lies inside another shape of its sketch is already a hole when the sketch is extruded, so it needs no cut: then remove this step. For a cut of its own, put the shape in a new sketch.`);
    if (own) this.fail('USED_BEFORE', `'${name}' is defined below this line`, span, 'Steps run from top to bottom. Move it above.');
    if (OP_BY_NAME.has(name)) this.fail('OWN_LINE', `${name}(...) needs a line of its own, with a name`, span, `Write my_${name} = ${name}(...) on a line above, and use my_${name} here.`);
    const near = closest(name, [...this.features.map((x) => x.id), ...[...this.broken].filter((n) => !n.startsWith('$'))]);
    return this.fail('UNKNOWN_NAME', `there is no step '${name}' (expected ${wanted})`, span, near ? `Did you mean ${near}?` : undefined, this.misspelt(name, this.features.map((x) => x.id), span));
  }

  private body(v: Value): Id {
    if (v.t !== 'ref' || v.path.length !== 1) this.fail('EXPECTED_BODY', 'expected the name of a body', v.span);
    const f = this.step(v.path[0]!.name, v.span, 'a body');
    const b = this.bodies.get(f.id);
    if (b === undefined) this.fail('NOT_A_BODY', `'${f.id}' is a ${f.kind}, and has no body`, v.span, f.kind === 'sketch' ? `Extrude it first: ${f.id}_body = extrude(${f.id}, distance: 10 mm)` : undefined);
    return b;
  }

  // ---------- faces and edges ----------

  /** The way the plane of a sketch faces, and its x direction. Undefined when only the built part can tell. */
  private lie(p: PlaneRef): { normal: Way; xDir: Way } | undefined {
    if (p.kind === 'origin') return ORIGIN_FRAMES[p.plane];
    if (p.kind === 'referencePlane') {
      // A plane at a distance from another one faces as that one does.
      const plane = this.features.find((x) => x.id === p.featureId);
      return plane?.kind === 'referencePlane' && plane.spec.method === 'offset' ? this.lie(plane.spec.base) : undefined;
    }
    if (p.kind !== 'face' || p.face.query) return undefined;
    const f = this.features.find((x) => x.id === p.face.key.split('/')[0]);
    if (f?.kind !== 'extrude') return undefined;
    const way = Object.values(LOOKS).find((w) => this.facesThatLook(f, w).includes(p.face.key));
    return way && frameOnFace([0, 0, 0], way, p.xAxis);
  }

  /** Where the plane of a sketch lies. Undefined when only the built part can tell. */
  private frameOf(p: PlaneRef): PlaneFrame | undefined {
    if (p.kind === 'origin') return ORIGIN_FRAMES[p.plane];
    const f = p.kind === 'referencePlane' ? this.features.find((x) => x.id === p.featureId) : undefined;
    if (f?.kind !== 'referencePlane' || f.spec.method !== 'offset') return undefined;
    const base = this.frameOf(f.spec.base);
    const far = this.valueOf(f.spec.distance);
    return base && far !== undefined ? offsetFrame(base, far) : undefined;
  }

  private valueOf(size: ScalarInput): number | undefined {
    const v = evaluateSource(size.expr, this.env);
    return v.kind === 'num' ? v.value : undefined;
  }

  /** How far along the normal of its sketch an extrude reaches, when its text says it. */
  private reach(f: Pick<ExtrudeFeature, 'extent' | 'direction'>): readonly [number, number] | undefined {
    if (f.extent.kind !== 'blind') return undefined;
    const far = this.valueOf(f.extent.distance) ?? 0;
    const back = f.extent.distance2 ? (this.valueOf(f.extent.distance2) ?? 0) : 0;
    if (f.direction.kind === 'symmetric') return [-far / 2, far / 2];
    return f.direction.flip ? [-far, back] : [-back, far];
  }

  /** The worm that a name means, with the middle of its thread along the normal of its sketch. */
  worm(path: readonly string[], here: SketchBuilder['data']): { readonly shape: WormShape; readonly name: string; readonly frame: PlaneFrame | undefined; readonly middle: number | undefined } | undefined {
    const step = path.length === 1 ? this.features.find((f) => f.id === path[0]) : undefined;
    const data = path.length === 2 ? this.sketches.get(path[0]!) : step?.kind === 'extrude' ? this.sketches.get(step.profiles[0]?.sketchId ?? '') : step ? this.sketches.get(step.id) : here;
    const found = data && (path.length === 1 && data !== here ? (data.worms.size === 1 ? [...data.worms][0] : undefined) : ([path.at(-1)!, data.worms.get(path.at(-1)!)] as const));
    if (!data || !found?.[1]) return undefined;
    const body = this.features.find((f): f is ExtrudeFeature => f.kind === 'extrude' && f.profiles[0]?.sketchId === data.id);
    const ends = body && this.reach(body);
    return { shape: found[1], name: `${data.id}.${found[0]}`, frame: data.frame, middle: ends && (ends[0] + ends[1]) / 2 };
  }

  /** The faces of an extrude that look one way: an end of it, or the outermost straight sides of its outline. More than one when they lie level. */
  private facesThatLook(f: Extract<Feature, { kind: 'extrude' }>, way: Way): string[] {
    const sketchId = f.profiles[0]?.sketchId;
    const owner = this.features.find((x) => x.id === sketchId);
    const sk = sketchId === undefined ? undefined : this.sketches.get(sketchId);
    const frame = owner?.kind === 'sketch' ? this.lie(owner.plane) : undefined;
    if (!sk || !frame) return [];
    const dot = (a: Way, b: Way): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    // `top` is the end further along the normal, also when the extrude is flipped.
    const along = dot(frame.normal, way);
    if (Math.abs(along) > 1 - LEVEL) return [`${f.id}/cap:${along > 0 ? 'top' : 'bottom'}`];
    const [u, w] = [dot(frame.xDir, way), dot(yDirOf({ origin: [0, 0, 0], ...frame }), way)];
    if (f.twist || Math.abs(along) > LEVEL || Math.max(Math.abs(u), Math.abs(w)) < 1 - LEVEL) return [];
    const spots = new Map(sk.entities.flatMap((e) => (e.kind === 'point' ? [[e.id, e.x * u + e.y * w] as const] : [])));
    const drawn = sk.entities.filter((e) => e.kind !== 'point' && !e.construction);
    const reach = drawn.flatMap((e) => (e.kind === 'line' || e.kind === 'arc' ? [spots.get(e.start)!, spots.get(e.end)!] : e.kind === 'circle' ? [spots.get(e.center)! + e.radius] : []));
    const far = Math.max(...reach);
    return drawn.flatMap((e) => (e.kind === 'line' && far - spots.get(e.start)! < LEVEL && far - spots.get(e.end)! < LEVEL ? [`${f.id}/lat:${e.id}`] : []));
  }

  /** Faces or edges a value names, and the body they are on. */
  topo(v: Value, type: TopoType): { refs: TopoRef[]; body: Id } {
    if (v.t === 'list') {
      const parts = v.items.map((x) => this.topo(x, type));
      if (parts.length === 0) this.fail('EMPTY_SELECTION', `expected one or more ${type}s`, v.span);
      const body = parts[0]!.body;
      if (parts.some((p) => p.body !== body)) this.fail('TWO_BODIES', `these ${type}s are on different bodies`, v.span, 'Use one step for each body.');
      return { refs: parts.flatMap((p) => p.refs), body };
    }
    const one = (key: string, by: Id, query?: TopoSelect, many = false): { refs: TopoRef[]; body: Id } => {
      const body = this.bodies.get(by);
      if (body === undefined) this.fail('NOT_A_BODY', `'${by}' has no body, so it has no ${type}s`, v.span);
      return { refs: [{ featureId: by, type, key, fingerprint: { ...NO_PRINT, type }, cardinality: many ? 'many' : 'one', ...(query ? { query } : {}) }], body };
    };
    // step.top, step.bottom, step.start, step.end
    if (v.t === 'ref' && v.path.length === 2) {
      const named = this.step(v.path[0]!.name, v.path[0]!.span, `a step with ${type}s`);
      const f = this.drawn(named);
      const side = v.path[1]!.name;
      if (f.kind === 'sketch') this.fail('NOT_A_FACE', `'${f.id}' is a sketch; faces belong to the step that made the body`, v.span);
      if (type !== 'face') this.fail('EXPECTED_EDGE', `${f.id}.${side} is a face, and an edge is needed here`, v.span, `Write edges(${f.id}.${side}) for all edges of that face.`);
      const ends = f.kind === 'extrude' ? ['top', 'bottom'] : f.kind === 'revolve' || f.kind === 'sweep' || f.kind === 'loft' ? ['start', 'end', 'top', 'bottom'] : [];
      const way = LOOKS[side];
      if (way && f.kind === 'extrude') {
        const keys = this.facesThatLook(f, way);
        if (keys.length === 1) return one(keys[0]!, named.id);
        this.fail('NOT_A_FACE', keys.length === 0 ? `'${f.id}' has no flat face that looks ${side}` : `'${f.id}' has ${keys.length} faces that look ${side}`, v.path[1]!.span, keys.length === 0 ? `Its faces are ${f.id}.top, ${f.id}.bottom, and ${f.id}.side(curve) for each curve of its sketch.` : `Name one: ${keys.map((k) => (k.includes('/cap:') ? `${f.id}.${k.split(':')[1]}` : `${f.id}.side(${k.split(':')[1]})`)).join(', ')}.`);
      }
      if (!ends.includes(side)) this.fail('NOT_A_FACE', `'${f.id}' (${f.kind}) has no face called '${side}'`, v.path[1]!.span, ends.length > 0 ? `It has ${ends.slice(0, 2).join(' and ')}, and side(curve) for each curve of its sketch.` : 'Choose by position: faces(body, normal: +Z, furthest: +Z).');
      return one(`${f.id}/cap:${side}`, named.id);
    }
    if (v.t === 'ref' && v.path.length === 1) {
      const name = v.path[0]!.name;
      const f = this.step(name, v.span, `${type}s`);
      const has = this.bodies.has(f.id);
      this.fail(`EXPECTED_${type.toUpperCase()}`, `'${name}' is a step, and ${type}s are needed here`, v.span, has ? `Write ${type}s(${name}) for all of them, or narrow it: ${type === 'edge' ? `edges(${name}, parallel: Z), edges(${name}.top)` : `${name}.top, faces(${name}, normal: +Z)`}.` : undefined);
    }
    if (v.t !== 'call') this.fail(`EXPECTED_${type.toUpperCase()}`, `expected ${type}s`, v.span, type === 'edge' ? 'Such as edges(plate, parallel: Z).' : 'Such as plate.top or faces(plate, normal: +Z).');
    // step.side(curve)
    if (v.path.length === 2 && v.path[1]!.name === 'side') {
      const named = this.step(v.path[0]!.name, v.path[0]!.span, 'a step with faces');
      const f = this.drawn(named);
      if (type !== 'face') this.fail('EXPECTED_EDGE', 'side(...) is a face, and an edge is needed here', v.span, 'Write edges(...) around it for all its edges.');
      const curve = v.args[0]?.value;
      if (v.args.length !== 1 || !curve) this.fail('MISSING_SETTING', 'side needs the name of one curve of the sketch', v.span);
      const sketchId = 'profiles' in f ? f.profiles[0]?.sketchId : 'sketchId' in f ? f.sketchId : undefined;
      const sk = sketchId !== undefined ? this.sketches.get(sketchId) : undefined;
      let name = curve.t === 'ref' ? curve.path.map((p) => p.name).filter((p, i) => !(i === 0 && p === sketchId)).join('_') : curve.t === 'str' ? curve.value : this.fail('EXPECTED_CURVE', 'side needs the name of a curve of the sketch', curve.span);
      if (sk && curve.t === 'ref') {
        // A circle is one curve, and is often called by the name the first side of a path would have.
        if (name.endsWith('_1') && !sk.entities.some((e) => e.id === name) && sk.entities.some((e) => e.kind === 'circle' && e.id === name.slice(0, -2))) name = name.slice(0, -2);
        const group = sk.groups.get(name);
        if (group && group.length === 1) name = group[0]!;
        else if (group) this.fail('SHAPE_NOT_CURVE', `'${name}' has ${group.length} sides; name one`, curve.span, `They are ${group.join(', ')}. Or name the face by the way it looks: ${['front', 'back', 'left', 'right', 'up', 'down'].filter((w) => f.kind === 'extrude' && this.facesThatLook(f, LOOKS[w]!).length === 1).map((w) => `${f.id}.${w}`).join(', ')}.`);
        const base = name.replace(/\.\d+$/, '');
        if (![...sk.entities, ...sk.extra].some((e) => e.id === base)) {
          const near = closest(name, sk.entities.filter((e) => e.kind !== 'point').map((e) => e.id));
          this.fail('UNKNOWN_NAME', `the sketch of '${f.id}' has no curve '${name}'`, curve.span, `${near ? `Did you mean ${near}? ` : ''}Its curves: ${sk.entities.filter((e) => e.kind !== 'point').map((e) => e.id).slice(0, 20).join(', ')}. These are the walls round the outline; the face at the end of the extrude is ${f.id}.top.`);
        }
      }
      return one(`${f.id}/lat:${name}`, named.id);
    }
    const op = v.path.length === 1 ? v.path[0]!.name : '';
    if (op === 'edge' && type === 'edge') {
      // edge(body, face, face) says the same as edge(face, face): the faces know their body.
      const [first] = v.args;
      const spare = v.args.filter((x) => !x.name).length === 3 && first!.value.t === 'ref' && first!.value.path.length === 1 && this.bodies.has(first!.value.path[0]!.name);
      const b = this.bind(spare ? { ...v, args: v.args.slice(1) } : v, OP_BY_NAME.get('edge')!);
      const av = b.need('a');
      const many = b.flag('many');
      if (av.t === 'str') {
        const by = this.maker(b.get('of'), av);
        return one(av.value, by, undefined, many);
      }
      const x = this.topo(av, 'face');
      const y = this.topo(b.get('b') ?? this.fail('MISSING_SETTING', 'edge needs two faces', v.span, 'Such as edge(plate.top, plate.side(outline_right)).'), 'face');
      const [p, q] = [x.refs[0]!, y.refs[0]!];
      if (x.refs.length !== 1 || y.refs.length !== 1 || p.query || q.query) this.fail('NAMED_FACES', 'edge needs two faces by name, such as plate.top and plate.side(...)', v.span, 'To choose by position use edges(body, on: face, ...).');
      const by = b.get('of') ? this.maker(b.get('of'), av) : p.featureId;
      return one(edgeKeyFromFaces(p.key, q.key), by, undefined, many);
    }
    if ((op === 'face' && type === 'face') || (op === 'vertex' && type === 'vertex')) {
      const b = this.bind(v, OP_BY_NAME.get(op)!);
      const key = b.need('key');
      return one(this.string(key), this.maker(b.get('of'), key), undefined, b.flag('many'));
    }
    if ((op === 'edges' && type === 'edge') || (op === 'faces' && type === 'face')) {
      const b = this.bind(v, OP_BY_NAME.get(op)!);
      const of = b.need('of');
      const faces = (x: Value): { keys: string[]; body: Id } => {
        const r = this.topo(x, 'face');
        if (r.refs.some((f) => f.query)) this.fail('NAMED_FACES', 'name the faces here, such as plate.top', x.span, 'A rule inside a rule is not supported. Combine the rules in one selection.');
        return { keys: r.refs.map((f) => f.key), body: r.body };
      };
      const isStep = of.t === 'ref' && of.path.length === 1;
      const scope = isStep ? this.step(of.path[0]!.name, of.span, 'a body or a step') : undefined;
      const onFaces = scope ? undefined : faces(of);
      const body = scope ? this.body(of) : onFaces!.body;
      const also = op === 'edges' ? b.get('on') : undefined;
      const extra = also ? faces(also) : undefined;
      if (extra && extra.body !== body) this.fail('TWO_BODIES', 'these faces are on another body', also!.span);
      const dir = (n: string): readonly [number, number, number] | undefined => {
        const x = b.get(n);
        if (!x) return undefined;
        const w = x.t === 'expr' ? x.text.replace(/\s/g, '') : x.t === 'ref' && x.path.length === 1 ? x.path[0]!.name : '';
        return DIRECTIONS[w] ?? this.fail('BAD_DIRECTION', 'expected a direction: X, Y, Z, +Z, -X ...', x.span);
      };
      const size = (x: Value) => this.quantity(x, LENGTH, 'length');
      const near = b.get('near');
      if (near && (near.t !== 'tuple' || near.items.length !== 3)) this.fail('EXPECTED_POINT', 'near is a place (x, y, z)', near.span);
      const kind = b.get('kind');
      const radius = b.get('radius');
      const parallel = dir('parallel');
      const normal = op === 'faces' ? dir('normal') : undefined;
      const furthest = dir('furthest');
      const on = [...(onFaces?.keys ?? []), ...(extra?.keys ?? [])];
      if (onFaces && extra) this.fail('NAMED_FACES', 'give the faces once: either first or with on:', also!.span);
      // With a param in it, the formula is kept too, so the choice follows the part when a size changes.
      const by = (what: 'near' | 'radius', r: readonly (Len & { constant: boolean })[]): Partial<TopoSelect> => {
        const formulas = r.every((x) => x.constant) ? undefined : r.map((x) => ({ expr: x.text }));
        return what === 'near' ? { near: r.map((x) => x.num) as unknown as [number, number, number], ...(formulas ? { nearBy: formulas } : {}) } : { radius: r[0]!.num, ...(formulas ? { radiusBy: formulas[0]! } : {}) };
      };
      const query: TopoSelect = {
        kind: 'select',
        ...(scope && scope.id !== body ? { madeBy: scope.id } : {}),
        ...(on.length > 0 ? { on } : {}),
        ...(parallel ? { parallel } : {}),
        ...(normal ? { normal } : {}),
        ...(kind ? { geom: kind.t === 'str' ? kind.value : kind.t === 'ref' ? kind.path[0]!.name : this.fail('BAD_WORD', 'expected a kind such as line, circle, plane or cylinder', kind.span) } : {}),
        ...(radius ? by('radius', [size(radius)]) : {}),
        ...(furthest ? { furthest } : {}),
        ...(near?.t === 'tuple' ? by('near', near.items.map(size)) : {}),
      };
      return one(this.written(v), body, query, true);
    }
    if (op === 'edge' && type === 'face') this.fail('EXPECTED_FACE', 'edge(...) is an edge already', v.span, 'Leave out the edges( ) around it, such as fillet(edge(FACE_A, FACE_B), radius: 2 mm).', this.around(v));
    const near = closest(op, OPS.filter((o) => o.group === 'select').map((o) => o.name));
    if (v.path.length === 1 && v.path[0]!.name === 'plane') this.fail('PLANE_INSIDE', 'a plane is a step of its own, and a sketch takes its name', v.span, 'Write it above the sketch, such as: mid = plane(YZ, offset: 10 mm), and then sketch(on: mid).', this.ownLine(v, 'plane'));
    return this.fail(`EXPECTED_${type.toUpperCase()}`, `'${v.path.map((p) => p.name).join('.')}(...)' does not give ${type}s`, v.span, near ? `Did you mean ${near}?` : type === 'edge' ? 'Use edges(...) or edge(face, face).' : 'Use step.top, step.side(curve) or faces(...).');
  }

  private source = '';

  /** For edges(edge(A, B)): the edges( ) around an edge that says nothing more. */
  private around(v: Value): Fix | undefined {
    const open = /\bedges\(\s*$/.exec(this.source.slice(0, v.span.start));
    const close = /^\s*\)/.exec(this.source.slice(v.span.end));
    return open && close ? { edits: [{ span: { start: open.index, end: v.span.start }, text: '' }, { span: { start: v.span.end, end: v.span.end + close[0].length }, text: '' }], says: 'edges( ) around one edge(...) was removed' } : undefined;
  }

  /** Whether a value names one face: step.top or step.side(curve). */
  private isFace(v: Value): boolean {
    return (v.t === 'ref' || v.t === 'call') && v.path.length === 2 && this.features.some((f) => f.id === v.path[0]!.name && f.kind !== 'sketch') && (v.t === 'call' ? v.path[1]!.name === 'side' : true);
  }

  /** The step a full name belongs to: said with `of`, or the first part of the name. */
  private maker(of: Value | undefined, key: Value): Id {
    if (of) {
      if (of.t !== 'ref' || of.path.length !== 1) this.fail('EXPECTED_STEP', 'expected the name of a step', of.span);
      return this.step(of.path[0]!.name, of.span, 'a step').id;
    }
    const first = key.t === 'str' ? key.value.split('/')[0]! : '';
    return this.step(first, key.span, 'the step that made it').id;
  }

  private onlyFace(v: Value): { ref: TopoRef; body: Id } {
    const { refs, body } = this.topo(v, 'face');
    if (refs.length !== 1) this.fail('ONE_FACE', 'one face is needed here', v.span);
    return { ref: { ...refs[0]!, cardinality: 'one' }, body };
  }

  private plane(v: Value, x?: Value): PlaneRef {
    if (v.t === 'ref' && v.path.length === 1) {
      const n = v.path[0]!.name;
      const f = this.features.find((q) => q.id === n);
      if (ORIGINS.includes(n) && !f) return { kind: 'origin', plane: n as OriginPlane };
      const alias = { YX: 'XY', ZY: 'YZ', ZX: 'XZ', top: 'XY', front: 'XZ', right: 'YZ' }[n];
      if (alias && !f) this.fail('UNKNOWN_PLANE', `there is no plane '${n}'`, v.span, `Did you mean ${alias}? The origin planes are XY, YZ and XZ.`);
      const g = this.step(n, v.span, 'a plane');
      if (g.kind === 'referencePlane') return { kind: 'referencePlane', featureId: g.id };
      this.fail('NOT_A_PLANE', `'${n}' is a ${g.kind}, not a plane`, v.span, this.bodies.has(n) ? `A flat face is a plane too: ${n}.top.` : undefined);
    }
    const { ref, body } = this.onlyFace(v);
    return { kind: 'face', target: body, face: ref, ...(x ? { xAxis: this.word(x, ['X', 'Y', 'Z'] as const) } : {}) };
  }

  private axis(v: Value): AxisRef {
    if (v.t === 'ref' && v.path.length === 1 && ['X', 'Y', 'Z'].includes(v.path[0]!.name)) return { kind: 'originAxis', axis: v.path[0]!.name as 'X' };
    if (v.t === 'ref' && v.path.length === 2 && this.sketches.has(v.path[0]!.name)) return this.sketchLine(v);
    if (v.t === 'call' && (v.path[0]!.name === 'edge' || v.path[0]!.name === 'edges')) {
      const { refs } = this.topo(v, 'edge');
      return { kind: 'edge', edge: { ...refs[0]!, cardinality: 'one' } };
    }
    if (v.t === 'ref' && v.path.length === 1) this.fail('NOT_AN_AXIS', `'${v.path[0]!.name}' is not an axis`, v.span, 'Use X, Y, Z, sketch.line, edge(...) or a round face.');
    return { kind: 'cylinder', face: this.onlyFace(v).ref };
  }

  /** The body an axis is on, when it is an edge or a round face. */
  private bodyOfAxis(a: AxisRef): Id | undefined {
    return a.kind === 'edge' ? this.bodies.get(a.edge.featureId) : a.kind === 'cylinder' ? this.bodies.get(a.face.featureId) : undefined;
  }

  /** The step that drew a body: for a copy, the step that drew the first one. Its faces have the same names on the copy. */
  private drawn(f: Feature): Feature {
    if (!('copy' in f) || !f.copy) return f;
    const first = this.features.find((x) => x.id === f.target);
    return first ? this.drawn(first) : f;
  }

  private sketchLine(v: Value): Extract<AxisRef, { kind: 'sketchLine' }> {
    const [sketchId, id] = this.member(v);
    const e = this.sketches.get(sketchId)!.entities.find((x) => x.id === id);
    if (e?.kind !== 'line') this.fail('NOT_A_LINE', `'${id}' is not a straight line`, v.span);
    return { kind: 'sketchLine', sketchId, lineId: id };
  }

  /** sketch.name to the sketch and one of its entities. */
  private member(v: Value): [Id, Id] {
    if (v.t !== 'ref' || v.path.length < 2) this.fail('EXPECTED_MEMBER', 'expected part of a sketch, such as base.axis', v.span, 'Write the sketch name, a dot, and the name inside it.');
    const sketchId = v.path[0]!.name;
    this.step(sketchId, v.path[0]!.span, 'a sketch');
    const sk = this.sketches.get(sketchId);
    if (!sk) this.fail('NOT_A_SKETCH', `'${sketchId}' is not a sketch`, v.path[0]!.span);
    const name = v.path.slice(1).map((p) => p.name).join('_');
    const all = [...sk.entities, ...sk.extra];
    if (all.some((e) => e.id === name)) return [sketchId, name];
    const g = sk.groups.get(name);
    if (g?.length === 1) return [sketchId, g[0]!];
    if (g) this.fail('SHAPE_NOT_CURVE', `'${name}' is a shape of ${g.length} curves; name one`, v.span, `They are ${g.slice(0, 20).join(', ')}.`);
    const near = closest(name, [...all.map((e) => e.id), ...sk.groups.keys()]);
    return this.fail('UNKNOWN_NAME', `sketch '${sketchId}' has nothing called '${name}'`, v.span, near ? `Did you mean ${near}?` : undefined);
  }

  // ---------- profiles ----------

  private profiles(v: Value): ProfileRef[] {
    if (v.t === 'list') return v.items.flatMap((x) => this.profiles(x));
    if (v.t === 'call' && v.path.length === 1 && v.path[0]!.name === 'sketch' && v.block) this.fail('OWN_LINE', 'sketch(...) needs a line of its own, with a name', v.path[0]!.span, 'Write my_sketch = sketch(...) { ... } on the lines above, and use my_sketch here.', this.ownLine(v, 'sketch'));
    const nameTok = v.t === 'ref' || v.t === 'call' ? v.path[0]! : this.fail('EXPECTED_PROFILE', 'expected a sketch, or sketch.region(outline)', v.span);
    const f = this.step(nameTok.name, nameTok.span, 'a sketch');
    const sk = this.sketches.get(f.id);
    if (!sk) this.fail('NOT_A_SKETCH', `'${f.id}' is a ${f.kind}, and a profile comes from a sketch`, nameTok.span, `Such as ${f.id}2 = extrude(some_sketch, distance: 5 mm).`);
    const found = regionsOf({ entities: sk.entities, extraEntities: sk.extra });
    const regions = found?.regions ?? [];
    const ids = (r: (typeof regions)[number]): ProfileRef => ({ sketchId: f.id, outer: [...r.outer.entities], holes: r.holes.map((h) => [...h.entities]) });
    const describe = (): string => regions.slice(0, 12).map((r) => `[${r.outer.entities.join(', ')}]${r.holes.length > 0 ? ` with ${r.holes.length} hole${r.holes.length === 1 ? '' : 's'}` : ''}`).join('; ');
    if (v.t === 'ref' && v.path.length === 1) {
      const all = materialRegions(regions);
      if (all.length === 0) {
        const why = found?.issues[0];
        this.fail('NO_CLOSED_SHAPE', `sketch '${f.id}' has no closed outline${why ? `: ${why.message}` : ''}`, v.span, 'An outline must end where it starts, with no gaps. Construction curves do not count.');
      }
      return all.map(ids);
    }
    if (v.t === 'ref' && v.path.length === 2) return this.region(f.id, sk, regions, ids, describe, [v], undefined, v.span);
    if (v.t === 'call' && v.path.length === 2 && v.path[1]!.name === 'region') {
      const outer = v.args.filter((x) => !x.name);
      const holes = v.args.find((x) => x.name?.name === 'holes');
      const other = v.args.find((x) => x.name && x.name.name !== 'holes');
      if (other) this.fail('UNKNOWN_SETTING', `region has no setting '${other.name!.name}'`, other.name!.span, 'It takes the outline, and holes: [[...], ...].');
      if (outer.length !== 1) this.fail('MISSING_SETTING', 'region needs one outline: the name of a shape, or a list of curves', v.span);
      const o = outer[0]!.value;
      return this.region(f.id, sk, regions, ids, describe, o.t === 'list' ? o.items : [o], holes?.value, v.span);
    }
    return this.fail('EXPECTED_PROFILE', 'expected a sketch, or sketch.region(outline)', v.span);
  }

  private curves(sketchId: Id, sk: SketchBuilder['data'], items: readonly Value[]): Id[] {
    return items.flatMap((x) => {
      const names = x.t === 'ref' ? x.path.map((p) => p.name) : x.t === 'str' ? [x.value] : this.fail('EXPECTED_CURVE', 'expected the name of a shape or curve', x.span);
      const name = (names[0] === sketchId && names.length > 1 ? names.slice(1) : names).join('_');
      const g = sk.groups.get(name);
      if (g) return g;
      if ([...sk.entities, ...sk.extra].some((e) => e.id === name.replace(/\.\d+$/, '').replace(/:outline:\d+$/, ''))) return [name];
      const near = closest(name, [...sk.groups.keys(), ...sk.entities.map((e) => e.id)]);
      return this.fail('UNKNOWN_NAME', `sketch '${sketchId}' has no shape '${name}'`, x.span, near ? `Did you mean ${near}?` : `Its shapes: ${[...sk.groups.keys()].slice(0, 20).join(', ')}.`);
    });
  }

  private region(sketchId: Id, sk: SketchBuilder['data'], regions: readonly DetectedRegion[], ids: (r: (typeof regions)[number]) => ProfileRef, describe: () => string, outer: readonly Value[], holes: Value | undefined, span: SourceSpan): ProfileRef[] {
    const names = this.curves(sketchId, sk, outer);
    if (holes) {
      if (holes.t !== 'list') this.fail('EXPECTED_LIST', 'holes is a list of outlines: [[a, b], [c]]', holes.span);
      const ref: ProfileRef = { sketchId, outer: [...new Set(names)].sort(), holes: holes.items.map((h) => [...new Set(this.curves(sketchId, sk, h.t === 'list' ? h.items : [h]))].sort()) };
      // Kept as written, also when the outline is not closed now: the build reports it, and the choice is not lost.
      return [ref];
    }
    const want = [...new Set(names)].sort().join(',');
    const hit = regions.filter((r) => [...r.outer.entities].sort().join(',') === want);
    if (hit.length === 0) this.fail('NO_CLOSED_SHAPE', `these curves do not bound one closed area of sketch '${sketchId}'`, span, regions.length > 0 ? `Areas: ${describe()}.` : 'The sketch has no closed area.');
    return hit.slice(0, 1).map(ids);
  }

  /** Open or closed curves in order: a whole sketch, or a list. */
  private chain(v: Value): { sketchId: Id; curves: Id[] } {
    if (v.t === 'ref' && v.path.length === 1) {
      const f = this.step(v.path[0]!.name, v.span, 'a sketch');
      const sk = this.sketches.get(f.id);
      if (!sk) this.fail('NOT_A_SKETCH', `'${f.id}' is not a sketch`, v.span);
      const curves = [...sk.entities, ...sk.extra].filter((e) => e.kind !== 'point' && !('construction' in e && e.construction)).map((e) => e.id);
      if (curves.length === 0) this.fail('NO_CURVES', `sketch '${f.id}' has no curves`, v.span);
      return { sketchId: f.id, curves };
    }
    const items = v.t === 'list' ? v.items : [v];
    const out: Id[] = [];
    let sketchId: Id | undefined;
    for (const x of items) {
      if (x.t !== 'ref' || x.path.length < 2) this.fail('EXPECTED_MEMBER', 'expected curves such as route.line1', x.span);
      const s = x.path[0]!.name;
      this.step(s, x.path[0]!.span, 'a sketch');
      const sk = this.sketches.get(s) ?? this.fail('NOT_A_SKETCH', `'${s}' is not a sketch`, x.path[0]!.span);
      if (sketchId !== undefined && s !== sketchId) this.fail('TWO_SKETCHES', 'the curves must come from one sketch', x.span);
      sketchId = s;
      out.push(...this.curves(s, sk, [x]));
    }
    return { sketchId: sketchId ?? this.fail('NO_CURVES', 'expected one or more curves', v.span), curves: out };
  }

  // ---------- statements ----------

  run(source: string, program: Program): void {
    this.source = source;
    // A size on a line of its own is a param, with or without the word.
    const steps = new Set<string>();
    for (const s of program.statements) {
      const v = s.value;
      if (s.kind === 'step' && s.name && v.t !== 'expr' && !(v.t === 'ref' && v.path.length === 1 && !steps.has(v.path[0]!.name))) steps.add(s.name.name);
    }
    const isSize = (s: Statement): boolean => s.kind === 'step' && s.name !== undefined && s.title === undefined && (s.value.t === 'expr' || (s.value.t === 'ref' && s.value.path.length === 1 && !steps.has(s.value.path[0]!.name)));
    const statements = program.statements.map((s) => (isSize(s) ? { ...s, kind: 'param' as const } : s));
    this.all = statements;
    this.diags.push(...program.diagnostics);
    for (const st of statements) if (st.kind === 'param' && st.name) this.pending.set(st.name.name, st);
    for (const st of statements) if (st.kind === 'param') this.param(st);
    for (const st of statements) {
      if (st.kind === 'param') continue;
      this.here = st.span;
      const n = this.features.length;
      if (!this.guard(() => this.top(st)) && st.name) this.broken.add(st.name.name);
      else if (this.features.length > n && st.name) this.steps.set(st.name.name, st);
    }
  }

  /** Gives a param another name everywhere, when its own name is taken by the language. `floor(x)` stays the function. */
  private otherName(name: string): Fix | undefined {
    const to = [`${name}_size`, `${name}_value`].find((n) => !new RegExp(`\\b${n}\\b`).test(this.source));
    const code = this.source.replace(/#[^\n]*|"[^"\n]*"/g, (m) => ' '.repeat(m.length));
    // As a number with a unit ("5 mm") or the name of a setting the word means something else, and nothing is changed.
    const uses = [...code.matchAll(new RegExp(`\\b${name}\\b`, 'g'))].filter((m) => !/^\s*\(/.test(code.slice(m.index + name.length)));
    if (!to || uses.some((m) => /[\d.]\s*$/.test(code.slice(0, m.index)) || /^\s*:/.test(code.slice(m.index + name.length)))) return undefined;
    return { edits: uses.map((m) => ({ span: { start: m.index, end: m.index + name.length }, text: to })), says: `the param '${name}' is now called '${to}', because ${name} has a meaning of its own` };
  }

  private readonly pending = new Map<string, Statement>();
  private readonly evaluating: string[] = [];

  /** Params may read each other in any order; each is evaluated when first needed. */
  private param(st: Statement): void {
    const name = st.name!.name;
    if (this.params.get(name) === st || this.broken.has(`$${name}`)) return;
    if (this.params.has(name)) {
      this.diags.push({ severity: 'error', code: 'DUPLICATE_NAME', message: `param '${name}' is defined twice`, span: st.name!.span });
      return;
    }
    const ok = this.guard(() => {
      const bad = parameterNameRefusal(name);
      if (bad) this.fail(bad.code, bad.message, st.name!.span, undefined, bad.code === 'RESERVED_NAME' ? this.otherName(name) : undefined);
      if (this.evaluating.includes(name)) this.fail('PARAM_CYCLE', `params depend on each other: ${[...this.evaluating.slice(this.evaluating.indexOf(name)), name].join(' -> ')}`, st.span);
      if (st.value.t === 'call' && st.value.path[0]!.name === 'raw') {
        const p = JSON.parse(this.string(st.value.args[0]!.value)) as Parameter;
        this.parameters.push({ ...p, id: name, name });
        this.params.set(name, st);
        this.broken.add(`$${name}`);
        return;
      }
      const text = this.textOf(st.value);
      const at = st.value.span;
      this.evaluating.push(name);
      try {
        let value: Num;
        try {
          for (const n of referencedNames(text)) {
            const dep = this.pending.get(n);
            if (dep) this.param(dep);
            if (this.broken.has(`$${n}`)) throw new CompileFailure(null);
          }
          value = evaluateSource(text, this.env);
        } catch (err) {
          if (!(err instanceof ExpressionError)) throw err;
          const span = err.span ? { start: at.start + err.span.start, end: Math.min(at.end, at.start + err.span.end) } : at;
          const unknown = err.code === 'UNKNOWN_IDENTIFIER' ? /'(.+)'/.exec(err.message)?.[1] : undefined;
          const near = unknown ? closest(unknown, this.pending.keys()) : undefined;
          return this.fail(err.code, unknown ? `there is no param '${unknown}'` : err.message, span, near ? `Did you mean ${near}?` : err.code === 'UNIT_MISMATCH' ? unitHint(text) : undefined);
        }
        let min: number | undefined;
        let max: number | undefined;
        let step: number | undefined;
        let comment: string | undefined;
        let scope: Parameter['scope'] = { kind: 'global' };
        const kind = value.kind === 'bool' ? 'boolean' : dimEquals(value.dim, LENGTH) ? 'length' : dimEquals(value.dim, ANGLE) ? 'angle' : dimEquals(value.dim, DIMENSIONLESS) ? 'number' : this.fail('WRONG_UNIT', `'${name}' is a ${formatDimension((value as Extract<Num, { kind: 'num' }>).dim)}; a param is a length, an angle, a number or true/false`, at);
        for (const s of st.settings) {
          const key = s.name?.name;
          if (key === 'min' || key === 'max' || key === 'step') {
            const n = this.quantity(s.value, kind === 'length' ? LENGTH : kind === 'angle' ? ANGLE : DIMENSIONLESS, kind === 'boolean' ? 'number' : kind).num;
            if (key === 'min') min = n;
            else if (key === 'max') max = n;
            else step = n;
          } else if (key === 'note') comment = this.string(s.value);
          else if (key === 'scope' && s.value.t === 'ref') scope = { kind: 'feature', featureId: s.value.path[0]!.name };
          else this.fail('UNKNOWN_SETTING', key ? `a param has no setting '${key}'` : 'a param setting needs a name', s.name?.span ?? s.value.span, 'It takes min, max, step and note.');
        }
        if (value.kind === 'num' && ((min !== undefined && value.value < min) || (max !== undefined && value.value > max))) this.fail('OUT_OF_RANGE', `'${name}' is outside its min and max`, at);
        this.env.set(name, value);
        this.parameters.push({ id: name, name, kind, expr: text, ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}), ...(step !== undefined ? { step } : {}), ...(comment !== undefined ? { comment } : {}), scope });
        this.params.set(name, st);
      } finally {
        this.evaluating.pop();
      }
    });
    if (!ok) this.broken.add(`$${name}`);
  }

  /** A name for a face, an edge or a list of them. It makes no step: later steps read it as what it names. */
  private selection(st: Statement, written: Value): boolean {
    const v = this.plain(written);
    const first = v.t === 'list' ? v.items[0] : v;
    if (!first) return false;
    const last = first.t === 'call' || first.t === 'ref' ? first.path.at(-1)!.name : '';
    const type = first.t === 'call' && first.path.length === 1 && ['edges', 'edge'].includes(last) ? 'edge' : (first.t === 'call' && ((first.path.length === 1 && ['faces', 'face'].includes(last)) || (first.path.length === 2 && last === 'side'))) || (first.t === 'ref' && first.path.length === 2 && ['top', 'bottom', 'start', 'end', ...Object.keys(LOOKS)].includes(last)) ? 'face' : null;
    if (type === null || !st.name) return false;
    this.nameIsFree(st.name.name, st.name.span);
    this.topo(v, type);
    this.selections.set(st.name.name, v);
    this.names.push(st);
    return true;
  }

  private freeName(id: string): string {
    let k = 2;
    while (this.features.some((f) => f.id === `${id}_${k}`) || this.broken.has(`${id}_${k}`) || this.selections.has(`${id}_${k}`)) k++;
    return `${id}_${k}`;
  }

  /** Moving or turning a shape that was joined takes the whole body along, which is hardly ever what was meant. */
  private movesAll(op: string, v: Value): void {
    if (v.t !== 'ref') return;
    const f = this.features.find((x) => x.id === v.path[0]!.name);
    if (!f || !('operation' in f) || f.operation === 'newBody') return;
    const body = this.bodies.get(f.id);
    this.warn('MOVES_WHOLE_BODY', `'${f.id}' is part of '${body}', so this ${op} takes the whole of '${body}' along`, v.span, `To place only this shape, leave out the ${op}, and draw its sketch where the shape belongs, such as end = plane(YZ, offset: 64 mm) and sketch(on: end).`);
  }

  private nameIsFree(id: string, span: SourceSpan): void {
    if (this.features.some((f) => f.id === id) || this.broken.has(id) || this.selections.has(id) || this.joints.some((j) => j.id === id)) this.fail('DUPLICATE_NAME', `'${id}' is already the name of a step above`, span, `Every step has its own name: write ${this.freeName(id)} = ... here. A step that changes a body, such as a cut, a pattern or a move, does not rename it: the body is still '${this.bodies.get(id) ?? id}' for the steps below. If this is a new version of the step above, remove the old one.`);
    if (ORIGINS.includes(id) || ['X', 'Y', 'Z', 'true', 'false'].includes(id)) this.fail('RESERVED_NAME', `'${id}' already has a meaning`, span);
  }

  /** A hole on circles that all have one size, with no diameter of its own: the size is the one that was drawn. */
  private drawnSize(v: Extract<Value, { t: 'call' }>, sketch: string): Fix | undefined {
    const st = this.all.find((s) => s.name?.name === sketch);
    const text = st ? this.words(st.span).replace(/#[^\n]*/g, '') : '';
    const sizes = new Set([...text.matchAll(/\bcircle\([^\n]*?\bdiameter:\s*([^,()\n]+)/g)].map((m) => m[1]!.trim()));
    const last = v.args.at(-1);
    if (sizes.size !== 1 || /\bradius:|\bcircle\((?![^\n]*diameter:)/.test(text) || !last) return undefined;
    return { edits: [{ span: { start: last.value.span.end, end: last.value.span.end }, text: `, diameter: ${[...sizes][0]!}` }], says: `the hole on '${sketch}' got the diameter of the circles drawn there, ${[...sizes][0]!}` };
  }

  /** A hole is drilled at points. A sketch of circles is cut out with an extrude, and the error says so. */
  private drillsPoints(v: Extract<Value, { t: 'call' }>): void {
    // With a diameter, the centres of the circles are the places.
    if (v.args.some((x) => x.name?.name === 'diameter')) return;
    const at = this.plain((v.args.find((x) => x.name?.name === 'at') ?? v.args.find((x) => !x.name))?.value ?? v);
    const sk = at.t === 'ref' && at.path.length === 1 ? this.sketches.get(at.path[0]!.name) : undefined;
    // The centre of a circle is a point too, but not one that was drawn to drill at.
    const centres = new Set(sk?.entities.flatMap((e) => (e.kind === 'circle' || e.kind === 'arc' ? [e.center] : [])));
    if (!sk || !sk.entities.some((e) => e.kind === 'circle') || sk.entities.some((e) => e.kind === 'point' && !centres.has(e.id))) return;
    const name = (at as Extract<Value, { t: 'ref' }>).path[0]!.name;
    this.fail('CIRCLES_NOT_POINTS', `'${name}' has circles, and a hole is drilled at points`, at.span, `To cut the circles out, write extrude(${name}, through: true, cut: BODY). For drilled holes, draw point((x, y)) in the sketch in place of each circle.`, this.drawnSize(v, name));
  }

  /** A plane or a sketch written inside a step, put on a line of its own above it. */
  private ownLine(v: Value, kind: 'plane' | 'sketch'): Fix | undefined {
    const st = this.all.find((s) => s.span.start <= v.span.start && v.span.end <= s.span.end);
    if (!st) return undefined;
    const wish = `${st.name?.name.replace(/_?sketch$/, '') || 'my'}_${kind}`;
    const name = new RegExp(`\\b${wish}\\b`).test(this.source) ? this.unused(kind) : wish;
    return { edits: [{ span: { start: st.span.start, end: st.span.start }, text: `${name} = ${kind === 'sketch' ? this.source.slice(v.span.start, v.span.end) : this.words(v.span)}\n` }, { span: v.span, text: name }], says: `the ${kind} written inside '${st.name?.name ?? 'a step'}' has a line of its own now, '${name}'` };
  }

  private unused(op: string): string {
    let k = 1;
    while (new RegExp(`\\b${op}_${k}\\b`).test(this.source)) k++;
    return `${op}_${k}`;
  }

  /** Another word for a step, when it takes the same settings here. */
  private sameStep(op: string, v: Extract<Value, { t: 'call' }>): string {
    const same = SAME_STEP[op];
    return same !== undefined && v.args.every((x) => !x.name || OP_BY_NAME.get(same)!.args.some((y) => y.name === x.name!.name)) ? same : op;
  }

  private top(st: Statement): void {
    const v = st.value.t === 'ref' ? this.plain(st.value) : st.value;
    if (this.selection(st, v)) return;
    if (v.t !== 'call') {
      if (v.t === 'ref' && v.path.length === 1 && st.name) {
        // Another name for a step. A step changes the body it names, so giving the result the old name again is not needed.
        const f = this.step(v.path[0]!.name, v.span, 'a step');
        const body = this.bodies.get(st.name.name);
        if (body !== undefined && body === this.bodies.get(f.id)) {
          this.warn('SAME_BODY', `'${st.name.name}' and '${f.id}' are the same body already: this line does nothing`, st.span, 'Remove this line. A step changes the body it names, so the first name still works.');
        } else {
          this.nameIsFree(st.name.name, st.name.span);
          this.selections.set(st.name.name, { t: 'ref', path: [{ name: f.id, span: v.span }], span: v.span });
        }
        this.names.push(st);
        return;
      }
      this.fail('NOT_A_STEP', 'expected a step such as plate = extrude(base, distance: 5 mm)', st.span, v.t === 'list' || v.t === 'tuple' ? 'There are no lists of places. Draw the places as points in a sketch, or repeat a shape there with grid(...) or ring(...).' : undefined);
    }
    const op = this.sameStep(v.path.map((p) => p.name).join('.'), v);
    if (op === 'hole') this.drillsPoints(v);
    const spec = v.path.length === 1 ? OP_BY_NAME.get(op) : undefined;
    const isStep = spec && !['shape', 'constraint', 'select'].includes(spec.group);
    if (!isStep) {
      const other = OTHER_NAMES[op];
      const near = closest(op, OPS.filter((o) => !['shape', 'constraint', 'select'].includes(o.group)).map((o) => o.name));
      this.fail('UNKNOWN_STEP', spec ? `${op} belongs inside ${spec.group === 'select' ? 'another step' : 'a sketch block'}` : `there is no step called '${op}'`, v.path[0]!.span, spec?.group === 'select' ? `Write it where it is used, such as fillet(${spec.name}(${spec.name === 'edge' ? 'BODY.top, BODY.side(NAME)' : 'BODY, near: (x, y, z)'}), radius: 2 mm).` : other ? `Use ${other}.` : near && !spec ? `Did you mean ${near}?` : undefined);
    }
    if (v.block && op !== 'sketch' && op !== 'variant') this.fail('NO_BLOCK', `${op} takes no { } block`, v.span);
    const b = this.bind(v, spec);
    if (op === 'raw') {
      this.raw(st, b);
      return;
    }
    if (spec.group === 'other') {
      this.setting(op, st, b, v.block);
      return;
    }
    if (!st.name) this.fail('NAME_NEEDED', `give this ${op} a name`, { start: st.span.start, end: v.path[0]!.span.end }, `Such as my_${op} = ${op}(...). Later steps use the name.`, { edits: [{ span: { start: st.span.start, end: st.span.start }, text: `${this.unused(op)} = ` }], says: `a ${op} without a name is now called '${this.unused(op)}'` });
    const id = st.name.name;
    if (spec.group === 'joint') {
      this.nameIsFree(id, st.name.span);
      this.joints.push(this.joint(op, { id, span: st.span }, b));
      this.names.push(st);
      return;
    }
    const known = this.bodies.get(id);
    if (op === 'union' || op === 'subtract' || op === 'common') {
      const bodies = b.rest('bodies').map((x) => this.body(x));
      if (bodies.length > 1 && new Set(bodies).size === 1) {
        // Joined already, with join: in an earlier step. Nothing is left to do, and the name still means that body.
        const cuts = op === 'subtract' && b.rest('bodies').slice(1).every((x) => x.t === 'ref' && this.features.some((f) => f.id === x.path[0]!.name && (f.kind === 'hole' || ('operation' in f && f.operation === 'cut'))));
        if (op !== 'union' && !cuts) this.fail('SELF_BOOLEAN', `these are all the same body, '${bodies[0]}'`, v.span, `A step with join: or cut: changes the body it names and makes no new one. ${op === 'subtract' ? 'That cut is made already: remove this line.' : 'Remove this line.'}`);
        if (cuts) this.warn('ALREADY_CUT', `this is cut out of '${bodies[0]}' already: this step does nothing`, v.span, 'Remove this line. A hole, or a step with cut:, cuts the body by itself.');
        else this.warn('ALREADY_JOINED', `these are one body already, '${bodies[0]}': this step does nothing`, v.span, 'Remove this line. A step with join: adds to the body by itself.');
        if (known !== bodies[0]) this.nameIsFree(id, st.name.span);
        if (known !== bodies[0]) this.selections.set(id, { t: 'ref', path: [{ name: bodies[0]!, span: v.span }], span: v.span });
        this.names.push(st);
        return;
      }
    }
    this.nameIsFree(id, st.name.span);
    const note = b.get('note');
    const base: StepBase = { id, name: st.title ?? titleOf(id), suppressed: b.flag('suppressed'), ...(note ? { comment: this.string(note) } : {}) };
    this.local = new Set(v.block?.flatMap((s) => (s.name ? [s.name.name] : [])));
    let f: Feature;
    try {
      f = this.feature(op, base, b, v.block && inlineSizes(v.block));
    } finally {
      this.local = new Set();
    }
    const problems = kindProblems(f);
    if (problems.length > 0) this.fail('BAD_STEP', problems.join(' '), v.span);
    this.features.push(f);
    const body = createsBody(f) ? f.id : writesBody(f);
    if (body !== undefined) this.bodies.set(f.id, body);
  }

  /**
   * A step or a param in its stored form. The app writes it for what the language cannot say as a working step: a size that is
   * zero now, a profile that is gone, a kind from a newer version. So a model with errors saves and opens as it is.
   */
  private raw(st: Statement, b: Bound): void {
    const data = b.need('data');
    let v: unknown;
    try {
      v = JSON.parse(this.string(data));
    } catch (err) {
      if (err instanceof CompileFailure) throw err;
      return this.fail('BAD_RAW', 'the stored form is not valid', data.span);
    }
    const stored = v as Feature;
    const f = typeof stored === 'object' && stored !== null && typeof stored.kind === 'string' ? wrapUnknownKind(stored) : stored;
    if (typeof f !== 'object' || f === null || typeof (f as { id?: unknown }).id !== 'string' || f.id !== st.name?.name || typeof f.kind !== 'string') this.fail('BAD_RAW', 'the stored form does not match its name', data.span);
    const problems = kindProblems(f);
    if (problems.length > 0) this.fail('BAD_RAW', problems.join(' '), data.span);
    this.features.push(f);
    if (f.kind === 'sketch') this.sketches.set(f.id, { id: f.id, entities: [...f.entities], extra: [...(f.extraEntities ?? [])], constraints: [...f.constraints], groups: new Map(), guesses: new Map(), onFace: f.plane.kind === 'face', gears: new Map(), racks: new Map(), pulleys: new Map(), worms: new Map(), turns: new Map(), frame: this.frameOf(f.plane) });
    const body = createsBody(f) ? f.id : writesBody(f);
    if (body !== undefined) this.bodies.set(f.id, body);
  }

  private setting(op: string, st: Statement, b: Bound, block?: readonly Statement[]): void {
    switch (op) {
      case 'model': {
        this.modelName = this.string(b.need('name'));
        const u = b.get('units');
        if (u) this.units = this.word(u, ['mm', 'cm', 'in'] as const);
        return;
      }
      case 'show': {
        const id = this.body(b.need('body'));
        const name = b.get('name');
        const visible = b.get('visible');
        this.shown.set(id, { ...(name ? { name: this.string(name) } : {}), ...(visible ? { visible: this.bool(visible) } : {}) });
        return;
      }
      case 'expect': {
        const triple = (v: Value, what: string): [number, number, number] => {
          if (v.t !== 'tuple' || v.items.length !== 3) this.fail('EXPECTED_POINT', `${what} is three lengths: (x, y, z)`, v.span);
          return v.items.map((x) => this.quantity(x, LENGTH, 'length').num) as [number, number, number];
        };
        const [size, hole, at] = [b.get('size'), b.get('hole'), b.get('at')];
        if (!size === !hole) this.fail('BAD_EXPECT', 'expect needs size: or hole: (one of them)', st.span, 'Such as expect(size: (80, 50, 60)), or expect(hole: 5.5 mm, at: (25, 0, 45)).');
        if (hole && !at) this.fail('BAD_EXPECT', 'expect(hole: ...) needs at: (x, y, z), a place on the middle line of the hole', st.span);
        this.expected.push({ span: st.span, ...(size ? { size: triple(size, 'size') } : {}), ...(hole ? { hole: this.quantity(hole, LENGTH, 'length').num } : {}), ...(at ? { at: triple(at, 'at') } : {}) });
        this.names.push(st);
        return;
      }
      case 'explode': {
        const body = this.body(b.need('body'));
        const by = b.need('by');
        if (by.t !== 'tuple' || by.items.length !== 3) this.fail('EXPECTED_POINT', 'by is three lengths: (x, y, z)', by.span, 'Such as explode(lid, by: (0, 0, 40 mm)).');
        if (this.exploded.has(body)) this.fail('DUPLICATE_NAME', `the place of '${body}' in the exploded view is given twice`, st.span, 'Keep one of the two lines.');
        this.exploded.set(body, { by: by.items.map((x) => this.quantity(x, LENGTH, 'length').num) as [number, number, number], span: st.span });
        this.names.push(st);
        return;
      }
      case 'drawing_size':
      case 'drawing_note': {
        const place = (n: string): readonly [number, number] => {
          const v = b.need(n);
          if (v.t !== 'tuple' || v.items.length !== 2) this.fail('EXPECTED_POINT', `${n} is two lengths: (x, y)`, v.span);
          return v.items.map((x) => this.quantity(x, LENGTH, 'length').num) as [number, number];
        };
        const common = { body: this.body(b.need('body')), view: this.word(b.need('view'), ['front', 'top', 'right'] as const), to: place('to'), at: place('at'), span: st.span };
        this.sheet.push(op === 'drawing_size' ? { ...common, from: place('from') } : { ...common, text: this.string(b.need('text')) });
        this.names.push(st);
        return;
      }
      case 'look': {
        const body = this.body(b.need('body'));
        const [material, color] = [b.get('material'), b.get('color')];
        if (!material && !color) this.fail('MISSING_SETTING', 'look needs material: or color:', st.span, 'Such as look(lid, material: petg, color: orange).');
        if (this.looks.has(body)) this.fail('DUPLICATE_NAME', `the look of '${body}' is given twice`, st.span, 'Keep one of the two lines.');
        const hex = color?.t === 'str' && /^#[0-9a-f]{6}$/i.test(color.value) ? color.value.toLowerCase() : undefined;
        this.looks.set(body, { ...(material ? { material: this.word(material, Object.keys(MATERIALS)) } : {}), ...(color ? { color: hex ?? COLOURS[this.word(color, [...Object.keys(COLOURS), '"#rrggbb"'])]! } : {}), span: st.span });
        this.names.push(st);
        return;
      }
      case 'rollback':
        this.rollback = this.features.at(-1)?.id ?? null;
        return;
      case 'suppress':
        return this.fail('NOT_A_STEP', 'suppress belongs in a variant block', st.span, 'To leave a step out, add suppressed: true to it.');
      case 'variant': {
        if (!st.name) this.fail('NAME_NEEDED', 'give this variant a name', st.span);
        const id = st.name.name;
        const overrides: Record<Id, string> = {};
        const off: Record<Id, boolean> = {};
        for (const s of block ?? []) {
          this.guard(() => {
            if (s.value.t === 'call' && s.value.path[0]!.name === 'suppress') {
              const q = this.bind(s.value, OP_BY_NAME.get('suppress')!);
              const target = q.need('step');
              const f = this.step(target.t === 'ref' ? target.path[0]!.name : '', target.span, 'a step');
              const value = q.get('off');
              off[f.id] = value ? this.bool(value) : true;
              return;
            }
            const n = s.name?.name;
            const p = this.parameters.find((x) => x.name === n);
            if (n === undefined || !p) this.fail('UNKNOWN_NAME', n === undefined ? 'expected name = value, or suppress(step)' : `there is no param '${n}'`, s.name?.span ?? s.span);
            overrides[p.id] = this.textOf(s.value);
          });
        }
        const c: Configuration = { id, name: st.title ?? titleOf(id), parameterOverrides: overrides, suppressionOverrides: off };
        const i = this.configurations.findIndex((x) => x.id === id);
        if (i >= 0) this.configurations[i] = c;
        else this.configurations.push(c);
        if (b.flag('active')) this.active = id;
        return;
      }
    }
  }

  // ---------- joints ----------

  /** What holds or drives a body, through all its joints. */
  private restsOn(body: Id): Id[] {
    const j = this.joints.find((x) => x.body === body && x.kind !== 'gears');
    const g = this.joints.find((x) => x.body === body && x.kind === 'gears');
    return [...(j && 'on' in j && j.on !== undefined ? [j.on] : []), ...(g?.kind === 'gears' ? [g.by] : [])];
  }

  private joint(op: string, base: { readonly id: Id; readonly span: SourceSpan }, b: Bound): Joint {
    /** One body has one joint that holds it, and nothing may hold itself in a circle. */
    const free = (v: Value, on: readonly Id[], gear = false): Id => {
      const body = this.body(v);
      const other = this.joints.find((j) => j.body === body && (gear ? j.kind === 'gears' : j.kind !== 'gears'));
      if (other) this.fail('TWO_JOINTS', `'${body}' already moves by the joint '${other.id}'`, v.span, 'One body has one joint. Put a part between them for a second movement.');
      if (on.includes(body)) this.fail('SAME_BODY', `'${body}' cannot be joined to itself`, v.span, 'These two names are one body. A joint needs two bodies: make the second one without join:.');
      const seen = new Set<Id>();
      for (const todo = [...on]; todo.length > 0; ) {
        const x = todo.pop()!;
        if (x === body) this.fail('JOINT_CIRCLE', `'${body}' would be held by itself`, v.span, 'Say it the other way round, or leave out one of these joints.');
        if (!seen.has(x)) todo.push(...this.restsOn(x));
        seen.add(x);
      }
      return body;
    };
    if (op === 'gears') {
      const by = this.body(b.need('first'));
      const bar = this.drawnIn(b.need('second'), 'racks');
      const screw = this.drawnIn(b.need('first'), 'worms');
      if (screw) {
        const wheel = this.gearOf(b.need('second'));
        if (wheel.gear.worm?.name !== `${screw.sketchId}.${screw.name}`) this.fail('NOT_A_GEAR', 'this gear was not drawn for this worm, so their teeth do not fit', b.need('second').span, `Draw it with meets: ${screw.sketchId}.${screw.name}, and it gets its place and its teeth from the worm.`);
        return { ...base, kind: 'gears', body: free(b.need('second'), [by], true), by, ratio: (wheel.gear.worm.way * screw.shape.starts) / wheel.gear.teeth, axis: wheel.axis, byAxis: { kind: 'gear', sketchId: screw.sketchId, pointId: `${screw.name}_c` } };
      }
      if (this.drawnIn(b.need('second'), 'worms')) this.fail('NOT_A_GEAR', `'${this.body(b.need('second'))}' is a worm, and a wheel cannot turn its worm`, b.need('second').span, 'Name the worm first and the wheel second: gears(screw, wheel).');
      if (bar) {
        const gear = this.gearOf(b.need('first'));
        const body = free(b.need('second'), [by], true);
        const { module, pressure } = bar.shape;
        if (Math.abs(module.num - gear.gear.module.num) > 1e-9 || Math.abs(pressure - gear.gear.pressure) > 1e-9) this.fail('BAD_SIZE', 'this gear and this rack cannot run together: their teeth differ', base.span, 'Draw the rack with meets: and the name of this gear.');
        const axis: JointAxis = { kind: 'ref', ref: { kind: 'sketchLine', sketchId: bar.sketchId, lineId: `${bar.name}_pitch` } };
        return { ...base, kind: 'gears', body, by, ratio: (gear.gear.teeth * module.num) / 2, axis, byAxis: gear.axis, rack: { spare: (module.num * Math.PI) / 2 } };
      }
      if (this.drawnIn(b.need('first'), 'racks')) this.fail('NOT_A_GEAR', `'${by}' is a rack, and the first of the two is the gear that is turned`, b.need('first').span, 'Name the gear first and the rack second: gears(pinion, bar).');
      const [small, large] = [this.drawnIn(b.need('first'), 'pulleys'), this.drawnIn(b.need('second'), 'pulleys')];
      if (small && large) {
        const about = (p: { readonly sketchId: Id; readonly name: string }): JointAxis => ({ kind: 'gear', sketchId: p.sketchId, pointId: `${p.name}_c` });
        // A belt turns both the same way, and two gears turn against each other.
        return { ...base, kind: 'gears', body: free(b.need('second'), [by], true), by, ratio: -small.shape.teeth / large.shape.teeth, axis: about(large), byAxis: about(small) };
      }
      if (small || large) this.fail('NOT_A_GEAR', `'${this.body(b.need(small ? 'second' : 'first'))}' was not made from a sketch with one pulley, and the other one is a pulley`, b.need(small ? 'second' : 'first').span, 'A belt runs on two pulleys: draw both with pulley(teeth: ...).');
      const [first, second] = [this.gearOf(b.need('first')), this.gearOf(b.need('second'))];
      const body = free(b.need('second'), [by], true);
      if (Math.abs(first.gear.module.num - second.gear.module.num) > 1e-9) this.fail('BAD_SIZE', 'these gears cannot run together: their modules differ', base.span, 'Draw the second one with meets: and it gets the module of the first.');
      return { ...base, kind: 'gears', body, by, ratio: first.gear.teeth / second.gear.teeth, axis: second.axis, byAxis: first.axis };
    }
    if (op === 'attach') {
      const on = this.body(b.need('to'));
      return { ...base, kind: 'fixed', body: free(b.need('body'), [on]), on };
    }
    const holder = b.get('on');
    const on = holder ? this.body(holder) : undefined;
    const body = free(b.need('body'), on === undefined ? [] : [on]);
    const line = b.need(op === 'hinge' ? 'axis' : 'along');
    // -Y is the axis Y the other way round.
    const against = ['-X', '-Y', '-Z'].find((x) => x === this.source.slice(line.span.start, line.span.end).replace(/\s/g, ''));
    const ref: AxisRef = against ? { kind: 'originAxis', axis: against[1] as 'X' } : this.axis(line);
    const at = op === 'hinge' ? b.get('at') : undefined;
    if (at && ref.kind !== 'originAxis') this.fail('BAD_AXIS', 'at: goes with axis: X, Y or Z', at.span, 'A face, an edge or a line has its own place: leave out at:.');
    if (at && (at.t !== 'tuple' || at.items.length !== 3)) this.fail('EXPECTED_POINT', 'at is a place on the axis: (x, y, z)', at.span);
    const place = at?.t === 'tuple' ? (at.items.map((x) => this.quantity(x, LENGTH, 'length').num) as [number, number, number]) : undefined;
    const named = ref.kind === 'edge' ? ref.edge.featureId : ref.kind === 'cylinder' ? ref.face.featureId : undefined;
    const size = (x: Value | undefined, otherwise: number): number => (!x ? otherwise : op === 'hinge' ? this.angle(x).num : this.length(x).num);
    const [from, to] = [size(b.get('from'), 0), size(b.get('to'), 2 * Math.PI)];
    if (from >= to) this.fail('BAD_SIZE', `from must be less than to`, (b.get('from') ?? b.get('to') ?? line).span, op === 'hinge' ? 'To turn the other way, write from: -110 deg, to: 0 deg.' : 'To slide the other way, write from: -80 mm, to: 0 mm.');
    const owner = named === undefined ? undefined : this.bodies.get(named);
    return { ...base, kind: op === 'hinge' ? 'hinge' : 'slider', body, ...(on !== undefined ? { on } : {}), axis: { kind: 'ref', ref, ...(owner !== undefined ? { body: owner } : {}), ...(place ? { at: place } : {}), ...(against ? { against: true as const } : {}) }, from, to };
  }

  /** The one gear, or the one rack, in the sketch that a body was made from. */
  private drawnIn<K extends keyof Drawn>(v: Value, kind: K): { readonly sketchId: Id; readonly name: string; readonly shape: Drawn[K] } | undefined {
    const body = this.body(v);
    for (const f of this.features) {
      if (f.kind !== 'extrude' || this.bodies.get(f.id) !== body) continue;
      const sketchId = f.profiles[0]?.sketchId ?? '';
      const all = [...(this.sketches.get(sketchId)?.[kind] ?? [])] as [string, Drawn[K]][];
      if (all.length !== 1) continue;
      const gone = this.features.find((x) => ['move', 'rotate', 'place', 'scale'].includes(x.kind) && this.bodies.get(x.id) === body);
      const what = { gears: 'gear', racks: 'rack', pulleys: 'pulley', worms: 'worm' }[kind];
      if (gone) this.fail('GEAR_MOVED', `'${body}' was moved by '${gone.id}', and gears(...) needs a ${what} where it was drawn`, v.span, `Draw it in its place: ${kind === 'racks' ? 'meets:' : 'center: or meets:'} in its sketch, on a plane at its height. Then leave out '${gone.id}'.`);
      return { sketchId, name: all[0]![0], shape: all[0]![1] };
    }
    return undefined;
  }

  /** The gear a body was made from, and the line through its middle. */
  private gearOf(v: Value): { readonly gear: GearShape; readonly axis: JointAxis } {
    const found = this.drawnIn(v, 'gears') ?? this.fail('NOT_A_GEAR', `'${this.body(v)}' was not made from a sketch with one gear`, v.span, 'Draw it with gear(teeth: ..., module: ...) in a sketch, and extrude that sketch.');
    return { gear: found.shape, axis: { kind: 'gear', sketchId: found.sketchId, pointId: `${found.name}_c` } };
  }

  /** Where a creating step puts its shape. */
  private result(b: Bound): { operation: 'newBody' | 'join' | 'cut' | 'intersect'; target?: Id } {
    const given = (['cut', 'join', 'intersect'] as const).filter((k) => b.get(k));
    if (given.length > 1) this.fail('ONE_RESULT', `give one of cut, join and intersect, not ${given.join(' and ')}`, b.span);
    const k = given[0];
    return k ? { operation: k, target: this.body(b.need(k)) } : { operation: 'newBody' };
  }

  private feature(op: string, base: StepBase, b: Bound, block?: readonly Statement[]): Feature {
    const flip = b.flag('flip');
    const bodyOr = (found: Id): Id => (b.get('body') ? this.body(b.need('body')) : found);
    const direction = <T extends string>(n: string, options: readonly T[], otherwise: T): T => (b.get(n) ? this.word(b.need(n), options) : otherwise);
    switch (op) {
      case 'sketch': {
        const plane = this.plane(b.need('on'), b.get('x'));
        const s = new SketchBuilder(this, base.id, plane.kind === 'face', this.frameOf(plane));
        if (!block) this.fail('NO_BLOCK', 'a sketch needs its shapes in { }', b.span, `Such as ${base.id} = sketch(on: XY) {\n  outline = circle(center: (0, 0), diameter: 10 mm)\n}`);
        const errors = this.errorCount();
        s.build(block);
        if (this.errorCount() > errors) throw new CompileFailure(null);
        this.sketches.set(base.id, s.data);
        this.guesses.set(base.id, s.data.guesses);
        const imported = b.get('imported');
        const f: SketchFeature = { ...base, kind: 'sketch', plane, entities: s.data.entities, constraints: s.data.constraints, ...(s.data.extra.length > 0 ? { extraEntities: s.data.extra } : {}), ...(imported ? { importedFrom: this.file(imported) } : {}) };
        return f;
      }
      case 'extrude':
        return this.extrude(base, b, flip);
      case 'revolve': {
        const profiles = this.profiles(b.need('profile'));
        const axis = b.need('axis');
        if (axis.t === 'ref' && axis.path.length === 1) this.fail('NOT_A_LINE', 'the axis of a revolve is a line drawn in the profile sketch', axis.span, `Add to the sketch: axis = line((0, 0), (0, 10), construction: true), then write axis: ${profiles[0]!.sketchId}.axis.`);
        const angle = b.get('angle');
        return { ...base, kind: 'revolve', profiles, axis: this.sketchLine(axis), angle: angle ? this.scalar(angle, 'angle') : { expr: '360 deg' }, ...this.result(b) };
      }
      case 'sweep': {
        const twist = b.get('twist');
        return { ...base, kind: 'sweep', profiles: this.profiles(b.need('profile')), path: this.route(b.need('path')), corner: direction('corners', ['mitre', 'round'], 'round'), orientation: direction('orientation', ['follow', 'upright', 'fixed'], 'follow'), ...(twist ? { twist: this.scalar(twist, 'angle') } : {}), ...this.result(b) };
      }
      case 'loft': {
        const end = b.get('end');
        const point = end ? (end.t === 'call' ? ({ kind: 'vertex', vertex: this.topo(end, 'vertex').refs[0]! } as const) : (([sketchId, p]) => ({ kind: 'sketchPoint', sketchId, point: p }) as const)(this.member(end))) : undefined;
        return { ...base, kind: 'loft', profiles: b.rest('profiles').flatMap((p) => this.profiles(p)), ...(point ? { endPoint: point } : {}), ruled: b.flag('ruled'), ...this.result(b) };
      }
      case 'rib': {
        const c = this.chain(b.need('curves'));
        const side = direction('side', ['centred', 'one', 'other'], 'centred');
        return { ...base, kind: 'rib', target: this.body(b.need('join')), ...c, thickness: this.size(b.need('thickness'), 'the thickness'), placement: side === 'one' ? 'oneSide' : side === 'other' ? 'otherSide' : 'centred', depth: this.size(b.need('depth'), 'the depth'), flip };
      }
      case 'surface':
        return { ...base, kind: 'surface', ...this.chain(b.need('curves')), depth: this.size(b.need('depth'), 'the depth'), flip };
      case 'import':
        return { ...base, kind: 'import', source: this.importSource(b, ['step', 'stl', '3mf'] as const) };
      case 'hole': {
        const at = b.need('at');
        const c = this.centres(at);
        const depth = b.get('depth');
        this.oneOf(b, 'a hole', ['depth', 'through']);
        const tip = b.get('tip');
        const bore = b.get('counterbore');
        const sink = b.get('countersink');
        if (bore && sink) this.fail('ONE_HEAD', 'a hole has a counterbore or a countersink, not both', b.span);
        const pair = (v: Value, what: string): readonly [Value, Value] => (v.t === 'tuple' && v.items.length === 2 ? [v.items[0]!, v.items[1]!] : this.fail('EXPECTED_SIZE', `${what} is (diameter, ${what === 'counterbore' ? 'depth' : 'angle'})`, v.span));
        const head = bore
          ? ({ kind: 'counterbore', diameter: this.size(pair(bore, 'counterbore')[0], 'the counterbore diameter'), depth: this.size(pair(bore, 'counterbore')[1], 'the counterbore depth') } as const)
          : sink
            ? ({ kind: 'countersink', diameter: this.size(pair(sink, 'countersink')[0], 'the countersink diameter'), angleDeg: this.scalar(pair(sink, 'countersink')[1], 'angle') } as const)
            : undefined;
        const sketch = this.features.find((x) => x.id === c.sketchId) as SketchFeature;
        const bodies = [...new Set(this.bodies.values())];
        const target = b.get('body') ? this.body(b.need('body')) : sketch.plane.kind === 'face' ? sketch.plane.target : bodies.length === 1 ? bodies[0]! : this.fail('BODY_NEEDED', 'say which body to drill', b.span, `Add body: with one of ${bodies.join(', ') || 'the bodies above'}.`);
        return { ...base, kind: 'hole', target, sketchId: c.sketchId, points: c.points, ...(flip ? { flip } : {}), diameter: this.size(b.need('diameter'), 'the diameter'), depth: depth ? { kind: 'blind', depth: this.size(depth, 'the depth'), ...(tip ? { drillPointAngle: this.scalar(tip, 'angle') } : {}) } : { kind: 'through' }, ...(head ? { head } : {}) };
      }
      case 'fillet': {
        const e = this.topo(b.need('edges'), 'edge');
        return { ...base, kind: 'fillet', target: bodyOr(e.body), edges: e.refs, radius: this.size(b.need('radius'), 'the radius') };
      }
      case 'chamfer': {
        const e = this.topo(b.need('edges'), 'edge');
        return { ...base, kind: 'chamfer', target: bodyOr(e.body), edges: e.refs, distance: this.size(b.need('distance'), 'the distance') };
      }
      case 'shell':
        return { ...base, kind: 'shell', target: this.body(b.need('body')), openFaces: this.topo(b.need('open'), 'face').refs, thickness: this.size(b.need('thickness'), 'the thickness'), direction: direction('direction', ['inward', 'outward'], 'inward') };
      case 'screw':
      case 'nut':
      case 'washer':
      case 'bearing':
      case 'motor':
      case 'insert':
      case 'part': {
        const given = b.need('size');
        // screw(M5, ...) and bearing(608, ...) can only mean one thing.
        const said = given.t === 'str' ? given.value : given.t === 'ref' || given.t === 'expr' ? this.words(given.span).trim() : '';
        const size = (op === 'motor' ? motorNamed(said) : op === 'part' ? partNamed(said) : undefined) ?? said;
        const motorLength = op === 'motor' ? b.get('length') : undefined;
        if (motorLength && MOTORS[size] && MOTORS[size].length === undefined) this.fail('UNKNOWN_SETTING', `a ${MOTORS[size].label} comes in one length`, motorLength.span, 'Leave length: out.');
        const sizes = standardSizes(op as StandardPartKind);
        const hash = op === 'part' ? b.get('sha256') : undefined;
        const own = hash ? { sha256: this.string(hash) } : undefined;
        if (own && !/^[0-9a-f]{64}$/.test(own.sha256)) this.fail('BAD_FILE', 'sha256 is the 64 letters and digits that name a stored shape', hash!.span, 'Copy the whole call as find_part or the Insert window gives it.');
        if (own && said === '') this.fail('NO_SUCH_PART', 'a part of your own needs its name', given.span);
        if (op === 'part' && !own && !sizes.includes(size)) {
          const near = searchParts(said).slice(0, 4).map((x) => x.call);
          this.fail('NO_SUCH_PART', `the library has no part ${size ? `'${size}'` : 'of that name'}`, given.span, near.length > 0 ? `Near it: ${near.join(', ')}.` : `It has ${partGroups()}: search it with other words. Draw what is not there as a plain body of its size.`);
        }
        if (!own && !sizes.includes(size)) this.fail('BAD_SIZE', `there is no ${op} ${size ? `'${size}'` : 'of that size'}`, given.span, `There are: ${sizes.map((x) => `"${x}"`).join(', ')}.`);
        const at = b.need('at');
        const places = (at.t === 'list' ? at.items : [at]).map((p) => {
          if (p.t !== 'tuple' || p.items.length !== 3) this.fail('EXPECTED_POINT', 'at is a place in space: (x, y, z), or a list of them', p.span, 'Such as at: (10, 0, 5) or at: [(10, 0, 5), (-10, 0, 5)].');
          return p.items.map((x) => this.scalar(x, 'length')) as unknown as readonly [ScalarInput, ScalarInput, ScalarInput];
        });
        if (places.length === 0) this.fail('EXPECTED_POINT', 'at needs at least one place', at.span);
        const f = b.get('facing');
        const way = f ? this.words(f.span).replace(/[\s+]/g, '') : 'Z';
        const facing = FACINGS.find((x) => x === way) ?? this.fail('BAD_DIRECTION', 'expected a direction: X, -X, Y, -Y, Z or -Z', f!.span);
        const turn = b.get('turn');
        return {
          ...base,
          kind: 'standardPart',
          part: op as StandardPartKind,
          size: own ? said : size,
          ...(own ? { file: own } : {}),
          ...(op === 'screw' ? { head: direction<ScrewHead>('head', ['socket', 'hex', 'countersunk'], 'socket'), length: this.size(b.need('length'), 'the length') } : {}),
          ...(motorLength ? { length: this.size(motorLength, 'the length') } : {}),
          places,
          facing,
          ...(turn ? { turn: this.scalar(turn, 'angle') } : {}),
        };
      }
      case 'thread': {
        const on = b.need('on');
        const hole = on.t === 'ref' && on.path.length === 1 ? this.step(on.path[0]!.name, on.span, 'a hole') : undefined;
        if (hole && hole.kind !== 'hole') this.fail('NOT_A_HOLE', `'${hole.id}' is a ${hole.kind}; a thread goes on a round face or a hole`, on.span, `For a round face write ${hole.id}.side(curve).`);
        const point = b.get('point');
        const face = hole ? undefined : this.onlyFace(on);
        const length = b.get('length');
        const clearance = b.get('clearance');
        const subject = hole ? ({ kind: 'hole', featureId: hole.id, point: point ? this.member(point)[1] : hole.points?.length === 1 ? hole.points[0]! : this.fail('MISSING_SETTING', 'say which hole with point:', b.span) } as const) : ({ kind: 'face', face: face!.ref } as const);
        return {
          ...base,
          kind: 'thread',
          target: bodyOr(hole ? (hole as Extract<Feature, { kind: 'hole' }>).target : face!.body),
          threadType: direction('type', ['external', 'internal'], hole ? 'internal' : 'external'),
          subject,
          standard: direction('standard', ['ISO-metric', 'UNC', 'UNF', 'BSP', 'NPT', 'custom'], 'ISO-metric'),
          size: this.string(b.need('size')),
          pitch: this.size(b.need('pitch'), 'the pitch'),
          length: length ? { kind: 'length', value: this.size(length, 'the length') } : { kind: 'full' },
          hand: direction('hand', ['right', 'left'], 'right'),
          clearance: clearance ? this.scalar(clearance, 'length') : { expr: '0 mm' },
          representation: b.flag('real') ? 'real' : 'drawn',
        };
      }
      case 'draft': {
        const f = this.topo(b.need('faces'), 'face');
        const pull = b.get('pull');
        return { ...base, kind: 'draft', target: bodyOr(f.body), faces: f.refs, pull: pull ? this.axis(pull) : { kind: 'originAxis', axis: 'Z' }, neutral: this.plane(b.need('neutral')), angle: this.scalar(b.need('angle'), 'angle') };
      }
      case 'thicken': {
        const f = this.topo(b.need('faces'), 'face');
        return { ...base, kind: 'thicken', target: bodyOr(f.body), faces: f.refs, thickness: this.size(b.need('thickness'), 'the thickness'), direction: direction('direction', ['outward', 'inward'], 'outward') };
      }
      case 'linear_pattern':
      case 'circular_pattern':
      case 'mirror': {
        const { seeds, target } = this.seeds(b.need('of'), b.get('body'));
        const angle = b.get('angle');
        const join = b.get('join');
        return {
          ...base,
          kind: 'pattern',
          seedFeatureIds: seeds,
          spec:
            op === 'mirror'
              ? { type: 'mirror', plane: this.plane(b.need('plane')), ...(join ? { join: this.bool(join) } : {}) }
              : op === 'linear_pattern'
                ? { type: 'linear', axis: this.axis(b.need('along')), count: this.scalar(b.need('count'), 'number'), spacing: this.scalar(b.need('spacing'), 'length') }
                : { type: 'circular', axis: this.axis(b.need('about')), count: this.scalar(b.need('count'), 'number'), angle: angle ? this.scalar(angle, 'angle') : { expr: '360 deg' } },
          target,
        };
      }
      case 'union':
      case 'subtract':
      case 'common': {
        const ids = b.rest('bodies').map((x) => this.body(x));
        if (ids.length < 2) this.fail('TWO_NEEDED', `${op} needs two or more bodies`, b.span);
        return { ...base, kind: 'boolean', op: op === 'common' ? 'intersect' : op, target: ids[0]!, tools: ids.slice(1), ...(b.flag('keep') ? { keepTools: true } : {}) };
      }
      case 'split':
        return { ...base, kind: 'split', target: this.body(b.need('body')), plane: this.plane(b.need('plane')), keep: direction('keep', ['both', 'one'], 'both'), flip };
      case 'delete':
        return { ...base, kind: 'deleteBody', bodies: b.rest('bodies').map((x) => this.body(x)) };
      case 'move': {
        const by = b.need('by');
        if (by.t !== 'tuple' || by.items.length !== 3) this.fail('EXPECTED_VECTOR', 'by is how far along x, y and z: (0, 0, 10 mm)', by.span);
        const [x, y, z] = by.items.map((i) => this.scalar(i, 'length'));
        if (!b.flag('copy')) this.movesAll('move', b.need('body'));
        return { ...base, kind: 'move', target: this.body(b.need('body')), offset: { x: x!, y: y!, z: z! }, copy: b.flag('copy') };
      }
      case 'rotate':
        if (!b.flag('copy')) this.movesAll('rotate', b.need('body'));
        return { ...base, kind: 'rotate', target: this.body(b.need('body')), axis: this.axis(b.need('about')), angle: this.scalar(b.need('angle'), 'angle'), copy: b.flag('copy') };
      case 'place': {
        const target = this.body(b.need('body'));
        const pair = (x: string, y: string, why: string): readonly [Value, Value] | undefined => {
          const [p, q] = [b.get(x), b.get(y)];
          if (!p && !q) return undefined;
          if (!p || !q) this.fail('MISSING_SETTING', `${p ? x : y} needs ${p ? y : x} too`, (p ?? q)!.span, why);
          return [p!, q!];
        };
        const touch = pair('face', 'on', 'Such as face: knob.bottom, on: shaft.top.');
        const line = pair('axis', 'around', 'Such as axis: wheel.side(bore), around: axle.side(rod).');
        if (!touch && !line) this.fail('MISSING_SETTING', 'place needs face and on, or axis and around, or all four', b.span, 'Such as place(knob, face: knob.bottom, on: shaft.top, axis: knob.side(bore), around: shaft.side(rod)). To move it by a distance, use move(knob, by: (0, 0, 10)).');
        const mine = (body: Id | undefined, v: Value, own: boolean): void => {
          if (body !== undefined && (body === target) !== own) this.fail('WRONG_BODY', own ? `this is on '${body}', and it must be on '${target}', the part that is placed` : `this is on '${target}', the part that is placed; it must be on another one`, v.span, 'face and axis are of the part itself. on and around are of what it goes to.');
        };
        const gap = b.get('gap');
        const turn = b.get('turn');
        if (gap && !touch) this.fail('MISSING_SETTING', 'gap needs face and on', gap.span);
        let touches: PlaceFeature['touch'];
        if (touch) {
          const { ref: face, body } = this.onlyFace(touch[0]);
          mine(body, touch[0], true);
          const on = this.plane(touch[1]);
          mine(on.kind === 'face' ? on.target : undefined, touch[1], false);
          touches = { face, on };
        }
        let along: PlaceFeature['line'];
        if (line) {
          const [axis, to] = [this.axis(line[0]), this.axis(line[1])];
          const holder = this.bodyOfAxis(to);
          mine(this.bodyOfAxis(axis), line[0], true);
          mine(holder, line[1], false);
          along = { axis, to, ...(holder !== undefined ? { target: holder } : {}) };
        }
        if (!b.flag('copy')) this.movesAll('place', b.need('body'));
        return { ...base, kind: 'place', target, ...(touches ? { touch: touches } : {}), ...(along ? { line: along } : {}), ...(gap ? { gap: this.scalar(gap, 'length') } : {}), ...(turn ? { turn: this.scalar(turn, 'angle') } : {}), copy: b.flag('copy') };
      }
      case 'scale':
        return { ...base, kind: 'scale', target: this.body(b.need('body')), factor: this.scalar(b.need('factor'), 'number'), copy: b.flag('copy') };
      case 'plane': {
        const from = b.get('from');
        const between = b.get('between');
        if (between) {
          if (between.t !== 'list' || between.items.length !== 2) this.fail('EXPECTED_LIST', 'between takes two planes: [XY, top_plane]', between.span);
          return { ...base, kind: 'referencePlane', spec: { method: 'midplane', a: this.plane(between.items[0]!), b: this.plane(between.items[1]!) } };
        }
        if (!from) this.fail('MISSING_SETTING', 'a plane needs the plane it is measured from', b.span, 'Such as plane(XY, offset: 20 mm).');
        const about = b.get('about');
        const angle = b.get('angle');
        const offset = b.get('offset');
        if (about || angle) {
          if (offset) this.fail('ONE_METHOD', 'give offset, or about and angle, not both', b.span, 'Use two plane steps.');
          return { ...base, kind: 'referencePlane', spec: { method: 'angle', base: this.plane(from), axis: this.axis(b.need('about')), angle: this.scalar(b.need('angle'), 'angle') } };
        }
        return { ...base, kind: 'referencePlane', spec: { method: 'offset', base: this.plane(from), distance: this.scalar(b.need('offset'), 'length') } };
      }
      case 'helix': {
        const edge = b.get('edge');
        const radius = b.get('radius');
        const turns = b.get('turns');
        const height = b.get('height');
        const end = b.get('end_radius');
        if (!edge === !radius) this.fail('MISSING_SETTING', 'a helix needs radius or edge (one of them)', b.span);
        if (!turns === !height) this.fail('MISSING_SETTING', 'a helix needs turns or height (one of them)', b.span);
        const about = b.get('about');
        return {
          ...base,
          kind: 'helix',
          start: edge ? { kind: 'circularEdge', edge: { ...this.topo(edge, 'edge').refs[0]!, cardinality: 'one' } } : { kind: 'radius', radius: this.size(radius!, 'the radius'), axis: about ? this.axis(about) : { kind: 'originAxis', axis: 'Z' } },
          pitch: this.size(b.need('pitch'), 'the pitch'),
          size: turns ? { kind: 'turns', turns: this.scalar(turns, 'number') } : { kind: 'height', height: this.size(height!, 'the height') },
          hand: direction('hand', ['right', 'left'], 'right'),
          ...(end ? { endRadius: this.scalar(end, 'length') } : {}),
        };
      }
    }
    return this.fail('UNKNOWN_STEP', `${op} cannot be built`, b.span);
  }

  private extrude(base: StepBase, b: Bound, flipped: boolean): Feature {
    const profiles = this.profiles(b.need('profile'));
    const res = this.result(b);
    const distance = b.get('distance');
    const through = b.flag('through');
    const to = b.get('to');
    // A cut that goes through needs no distance as well.
    if (through && distance && !to && res.operation === 'cut') {
      const st = this.all.find((s) => s.kind === 'step' && s.value.span.start === b.span.start);
      const call = st?.value;
      this.fail('ONE_METHOD', 'an extrude takes only one of distance or through: true, and this gives both', b.span, 'Keep one, and remove the other.', call?.t === 'call' ? { edits: [this.without(call, distance)], says: `'${st!.name?.name}' goes right through, so its distance was removed` } : undefined);
    }
    this.oneOf(b, 'an extrude', ['distance', 'through', 'to'], 'Such as distance: 5 mm.');
    if (through && res.operation === 'newBody') this.fail('THROUGH_WHAT', 'through needs a body to go through', b.span, 'Add cut: with the name of the body.');
    const back = b.get('back');
    const symmetric = b.flag('symmetric');
    if ((back || (symmetric && !through)) && !distance) this.fail('DISTANCE_NEEDED', `${back ? 'back' : 'symmetric'} needs distance`, b.span);
    if (back && symmetric) this.fail('ONE_METHOD', 'give back or symmetric, not both', b.span);
    // On a face the normal points out of the body, so a cut goes the other way: into it. `flip` reverses either rule.
    const flip = flipped !== intoBody(this.features, profiles[0]!.sketchId, res.operation);
    // All the way through means both ways from a plane, which may lie in the middle of the part. `flip` chooses one side.
    const bothWays = through && res.operation === 'cut' && !b.get('flip') && !onFace(this.features, profiles[0]!.sketchId);
    const dir: ExtrudeDirection = symmetric || bothWays ? { kind: 'symmetric' } : back ? { kind: 'twoSided', flip } : { kind: 'oneSide', flip };
    let extent: ExtrudeExtent;
    if (through) extent = { kind: 'throughAll' };
    else if (to) {
      const plane = this.plane(to);
      const extra = b.get('extra');
      const offset = extra ? { offset: this.scalar(extra, 'length') } : {};
      extent = plane.kind === 'face' ? { kind: 'toFace', face: plane.face, ...offset } : { kind: 'toPlane', plane, ...offset };
    } else extent = { kind: 'blind', distance: this.size(distance!, 'the distance'), ...(back ? { distance2: this.size(back, 'back') } : {}) };
    const f: ExtrudeFeature = { ...base, kind: 'extrude', profiles, direction: dir, extent, ...res };
    const sk = this.sketches.get(profiles[0]!.sketchId);
    const turns = [...(sk?.turns ?? [])];
    if (turns.length === 0) return f;
    if (turns.length > 1) this.fail('ONE_TWIST', `${turns.map(([n]) => `'${n}'`).join(' and ')} each turn about their own middle, and one extrude can turn only one`, b.span, 'Draw each in a sketch of its own.');
    const wheel = sk!.gears.get(turns[0]![0]);
    const ends = this.reach(f);
    if (wheel?.worm && ends && Math.abs((ends[0] + ends[1]) / 2 - wheel.worm.height) > 0.05) {
      const h = wheel.worm.height;
      this.warn('WORM_OFF_CENTRE', `the axis of the worm lies ${fmt(Number(h.toFixed(3)))} mm above the sketch of this wheel, and the middle of the wheel at ${fmt(Number(((ends[0] + ends[1]) / 2).toFixed(3)))} mm`, b.span, h > 0 ? `Make its distance ${fmt(Number((2 * h).toFixed(3)))} mm, or draw it on a plane half its thickness below the axis of the worm.` : 'Draw it on a plane half its thickness below the axis of the worm.');
    }
    return { ...f, twist: { lead: { expr: turns[0]![1].text }, about: `${turns[0]![0]}_c` } };
  }

  private route(v: Value): SweepPath {
    if (v.t === 'ref' && v.path.length === 1) {
      const f = this.step(v.path[0]!.name, v.span, 'a sketch or a helix');
      if (f.kind === 'helix') return { kind: 'helix', featureId: f.id };
    }
    const first = v.t === 'list' ? v.items[0] : v;
    if (first?.t === 'call') return { kind: 'edges', edges: this.topo(v, 'edge').refs };
    return { kind: 'sketchCurves', ...this.chain(v) };
  }

  /** Hole centres: a whole sketch, one point, a named ring or grid of points, or a list. */
  private centres(v: Value): { sketchId: Id; points: Id[] } {
    if (v.t === 'list') {
      const parts = v.items.map((x) => this.centres(x));
      const sketchId = parts[0]?.sketchId ?? this.fail('NO_POINTS', 'expected one or more points', v.span);
      if (parts.some((p) => p.sketchId !== sketchId)) this.fail('TWO_SKETCHES', 'the points must come from one sketch', v.span);
      return { sketchId, points: parts.flatMap((p) => p.points) };
    }
    if (v.t !== 'ref') this.fail('EXPECTED_POINT', 'the places of holes are points of a sketch, not numbers', v.span, 'Draw them first: spots = sketch(on: BODY.top) { a = point((10, 5)) }, with a line for each point. Then write hole(spots, ...). The sketch lies on the face the drill enters.');
    const f = this.step(v.path[0]!.name, v.path[0]!.span, 'a sketch');
    const sk = this.sketches.get(f.id) ?? this.fail('NOT_A_SKETCH', `'${f.id}' is not a sketch`, v.span);
    const pointsOf = (id: Id): Id[] => {
      const e = sk.entities.find((x) => x.id === id);
      return e?.kind === 'point' ? [id] : e?.kind === 'circle' ? [e.center] : [];
    };
    if (v.path.length === 1) {
      const owned = new Set(sk.entities.flatMap((e) => (e.kind === 'line' || e.kind === 'arc' ? [e.start, e.end, ...(e.kind === 'arc' ? [e.center] : [])] : e.kind === 'spline' ? e.controlPoints : [])));
      const points = sk.entities.filter((e) => e.kind === 'point' && !owned.has(e.id) && !e.construction).map((e) => e.id);
      if (points.length === 0) this.fail('NO_POINTS', `sketch '${f.id}' has no points for holes`, v.span, 'Add points: a = point((10 mm, 0)), or marks = ring(point(), ...).');
      return { sketchId: f.id, points };
    }
    const name = v.path.slice(1).map((p) => p.name).join('_');
    const group = sk.groups.get(name);
    const points = (group ?? [name]).flatMap(pointsOf);
    if (points.length === 0) {
      this.member(v);
      this.fail('NO_POINTS', `'${name}' has no point for a hole`, v.span);
    }
    return { sketchId: f.id, points };
  }

  private seeds(v: Value, bodyValue: Value | undefined): { seeds: Id[]; target: Id } {
    const items = v.t === 'list' ? v.items : [v];
    const steps = items.map((x) => (x.t === 'ref' && x.path.length === 1 ? this.step(x.path[0]!.name, x.span, 'a step') : this.fail('EXPECTED_STEP', 'expected the name of a step or a body', x.span, x.t === 'call' ? REPEAT_IN_SKETCH : undefined)));
    if (steps.length === 0) this.fail('EXPECTED_STEP', 'name what to repeat', v.span);
    const given = bodyValue ? this.body(bodyValue) : undefined;
    // One body on its own is repeated whole. A step that changed a body is repeated as a step.
    if (v.t !== 'list' && this.bodies.get(steps[0]!.id) === steps[0]!.id && given === undefined) return { seeds: [], target: steps[0]!.id };
    const target = given ?? this.bodies.get(steps[0]!.id) ?? this.fail('NOT_A_BODY', `'${steps[0]!.id}' changes no body, so it cannot be repeated`, items[0]!.span, steps[0]!.kind === 'sketch' ? REPEAT_IN_SKETCH : undefined);
    return { seeds: steps.map((s) => s.id), target };
  }

  private importSource<F extends string>(b: Bound, formats: readonly F[]) {
    return { fileName: this.string(b.need('file')), format: this.word(b.need('format'), formats), units: this.word(b.need('units'), ['mm', 'cm', 'm', 'in'] as const), sha256: this.string(b.need('sha256')), bytes: this.number(b.need('bytes')), storage: 'blob' as const };
  }

  private file(v: Value): SketchImportSource {
    if (v.t !== 'call' || v.path[0]!.name !== 'import') this.fail('BAD_IMPORT', 'expected import("name", format: dxf, ...)', v.span);
    return this.importSource(this.bind(v, OP_BY_NAME.get('import')!), ['dxf', 'svg'] as const);
  }

  document(id: Id): ModelDocument {
    const made = this.features.filter(createsBody);
    const bodies: BodyRecord[] = made.map((f) => ({ id: f.id, name: this.shown.get(f.id)?.name ?? f.name, visible: this.shown.get(f.id)?.visible ?? true }));
    return {
      ...emptyDocument(id, this.modelName),
      displayLengthUnit: this.units,
      parameters: [...this.parameters].sort((x, y) => this.params.get(x.name)!.span.start - this.params.get(y.name)!.span.start),
      features: this.features,
      rollbackFeatureId: this.rollback === this.features.at(-1)?.id ? null : this.rollback,
      bodies,
      configurations: this.configurations,
      activeConfigurationId: this.active,
    };
  }
}

/** Whether an extrude goes against its sketch's normal unless told otherwise: a cut from a sketch on a face goes into the body. */
export function intoBody(features: readonly Feature[], sketchId: Id, operation: string): boolean {
  return operation === 'cut' && onFace(features, sketchId);
}

export function onFace(features: readonly Feature[], sketchId: Id): boolean {
  const s = features.find((f) => f.id === sketchId);
  return s?.kind === 'sketch' && s.plane.kind === 'face';
}

/** A size with a name inside a sketch, `x = width / 2`, is put in where the name is used. It belongs to that sketch only. */
function inlineSizes(block: readonly Statement[]): readonly Statement[] {
  const sizes = new Map<string, string>();
  const shapes = new Set(block.filter((s) => s.value.t === 'call').map((s) => s.name?.name));
  const words = (text: string): string => text.replace(/(?<![\w.])[A-Za-z_]\w*(?![\w(])/g, (w) => sizes.get(w) ?? w);
  const put = (v: Value): Value => {
    if (v.t === 'list' || v.t === 'tuple') return { ...v, items: v.items.map(put) };
    if (v.t === 'call') return { ...v, args: v.args.map((x) => ({ ...x, value: put(x.value) })) };
    if (v.t === 'expr') return { ...v, text: words(v.text) };
    const size = v.t === 'ref' && v.path.length === 1 ? sizes.get(v.path[0]!.name) : undefined;
    return size === undefined ? v : { t: 'expr', text: size, span: v.span };
  };
  const out: Statement[] = [];
  for (const st of block) {
    const v = put(st.value);
    const text = v.t === 'expr' ? v.text : v.t === 'ref' && v.path.length === 1 && !shapes.has(v.path[0]!.name) ? v.path[0]!.name : undefined;
    if (st.name && text !== undefined && !shapes.has(st.name.name)) sizes.set(st.name.name, `(${text})`);
    else out.push({ ...st, value: v });
  }
  return out;
}

export function compileProgram(source: string, options: CompileOptions = {}): Compiled {
  const program = parseProgram(source);
  const c = new Compiler();
  c.run(source, program);
  const diagnostics = [...c.diags].sort((x, y) => x.span.start - y.span.start);
  return { document: c.document(options.id ?? 'doc-untitled'), diagnostics, ok: !diagnostics.some((d) => d.severity === 'error'), program: { ...program, statements: c.all }, steps: c.steps, params: c.params, names: c.names, expected: c.expected, joints: c.joints, exploded: c.exploded, looks: c.looks, sheet: c.sheet, guesses: c.guesses };
}

