// The base of the compiler: errors, the settings of a call checked against the catalogue, plain values, and names of steps.

import { ANGLE, DIMENSIONLESS, ExpressionError, LENGTH, dimEquals, evaluateSource, formatDimension, referencedNames, type Dimension, type Value as Num } from '../expr';
import type { Configuration, Feature, Id, ModelDocument, Parameter, ScalarInput } from '../schema/types';
import { COMMON_ARGS, OP_BY_NAME, closest, editDistance, type ArgSpec, type OpSpec } from './catalog';
import type { Joint } from './joints';
import { SketchBuilder, fmt, type SizePlace } from './sketch';
import { type Diag, type Fix, type SourceSpan, type Statement, type Value, quoteName } from './syntax';
import { type Compiled, type Len, type SheetMark, type Expected, type Drawn, type MotorShaft, CompileFailure, type Bound, unitHint } from './compile-types';

const CONSTRAINT_ARGS: readonly ArgSpec[] = [
  { name: 'reference', type: 'true', doc: 'measured only, not enforced' },
  { name: 'label', type: '(dx, dy)', doc: 'where its size is written' },
];

export abstract class Values {
  readonly diags: Diag[] = [];
  readonly features: Feature[] = [];
  readonly env = new Map<string, Num>();
  readonly guesses = new Map<Id, ReadonlyMap<Id, SourceSpan>>();
  readonly sizes = new Map<Id, ReadonlyMap<Id, SizePlace>>();
  readonly steps = new Map<Id, Statement>();
  readonly params = new Map<string, Statement>();
  protected readonly parameters: Parameter[] = [];
  protected readonly bodies = new Map<Id, Id>();
  /** Where the shaft of each motor is, as the motor was written. */
  protected readonly shafts = new Map<Id, MotorShaft>();
  protected readonly sketches = new Map<Id, SketchBuilder['data']>();
  /** Names for a face, an edge or a list of them, so that a program can say `lid = plate.top` once and use it often. */
  protected readonly selections = new Map<string, Value>();
  /** The names of the sketch block being read. */
  protected local: ReadonlySet<string> = new Set();
  /** The statements that only give a name. */
  readonly names: Statement[] = [];
  /** The body each `show` line is about. */
  readonly shows = new Map<Statement, Id>();
  readonly expected: Expected[] = [];
  readonly joints: Joint[] = [];
  readonly exploded = new Map<Id, { readonly by: readonly [number, number, number]; readonly span: SourceSpan }>();
  /** Names whose step has an error. A step that uses one is left out silently: one mistake gives one error. */
  protected readonly broken = new Set<string>();
  readonly looks = new Map<Id, { readonly material?: string; readonly color?: string; readonly bought?: string; readonly span: SourceSpan }>();
  readonly sheet: SheetMark[] = [];
  protected readonly shown = new Map<Id, { name?: string; visible?: boolean }>();
  protected readonly configurations: Configuration[] = [{ id: 'default', name: 'Default', parameterOverrides: {}, suppressionOverrides: {} }];
  protected active = 'default';
  protected rollback: Id | null = null;
  protected modelName = 'Untitled part';
  protected units: ModelDocument['displayLengthUnit'] = 'mm';
  /** The statements as they were understood: a size without the word param is a param. */
  all: readonly Statement[] = [];
  here: SourceSpan = { start: 0, end: 0 };

  /** The program as it was written. */
  protected source = '';

  // ---------- errors ----------

  fail(code: string, message: string, span: SourceSpan, hint?: string, fix?: Fix): never {
    throw new CompileFailure({ severity: 'error', code, message, span, ...(hint ? { hint } : {}), ...(fix ? { fix } : {}) });
  }

  /** A finding that does not stop the build. */
  warn(code: string, message: string, span: SourceSpan, hint?: string): void {
    this.diags.push({ severity: 'warning', code, message, span, ...(hint ? { hint } : {}) });
  }

  /** The gears and pulleys of each sketch. */
  get wheels(): Compiled['wheels'] {
    return this.sketches;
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

  protected errorCount(): number {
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
    const extra = spec.group === 'constraint' ? CONSTRAINT_ARGS : ['create', 'modify', 'repeat', 'body', 'reference', 'sketch', 'standard'].includes(spec.group) ? COMMON_ARGS : [];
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
  protected plain(v: Value): Value {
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
  protected written(v: Value): string {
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

  protected isOn(v: Value): boolean {
    return !(v.t === 'ref' && v.path.length === 1 && v.path[0]!.name === 'false');
  }

  // ---------- plain values ----------

  protected textOf(v: Value): string {
    if (v.t === 'expr') return v.text;
    if (v.t === 'ref' && v.path.length === 1) return v.path[0]!.name;
    if (v.t === 'ref' && v.path.length === 2 && this.sketches.has(v.path[0]!.name)) this.fail('NOT_A_VALUE', 'a size cannot be read from a sketch', v.span, 'Put the size in a param and use the param in both places.');
    return this.fail('EXPECTED_VALUE', 'expected a number or an expression', v.span);
  }

  protected quantity(v: Value, dim: Dimension, what: 'length' | 'angle' | 'number'): Len & { constant: boolean } {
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
  protected size(v: Value, what: string): ScalarInput {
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

  protected step(name: string, span: SourceSpan, wanted: string): Feature {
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

  protected body(v: Value): Id {
    if (v.t !== 'ref' || v.path.length !== 1) this.fail('EXPECTED_BODY', 'expected the name of a body', v.span);
    const f = this.step(v.path[0]!.name, v.span, 'a body');
    const b = this.bodies.get(f.id);
    if (b === undefined) this.fail('NOT_A_BODY', `'${f.id}' is a ${f.kind}, and has no body`, v.span, f.kind === 'sketch' ? `Extrude it first: ${f.id}_body = extrude(${f.id}, distance: 10 mm)` : undefined);
    return b;
  }

  /** Whether a value names one face: step.top or step.side(curve). */
  protected isFace(v: Value): boolean {
    return (v.t === 'ref' || v.t === 'call') && v.path.length === 2 && this.features.some((f) => f.id === v.path[0]!.name && f.kind !== 'sketch') && (v.t === 'call' ? v.path[1]!.name === 'side' : true);
  }
}
