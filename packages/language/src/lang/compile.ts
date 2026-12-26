// The CAD language compiler (ADR-019): program text to the feature history the engine builds (a ModelDocument), with errors that
// say what is wrong, where, and what to write instead. It checks everything that can be known without geometry. What needs
// geometry (does the fillet fit, does the cut touch) is reported by the build, against the same source positions.
//
// It is deterministic, runs nothing from the text, and always goes on after an error, so one pass reports every problem.
//
// This file reads the statements in order. What a value, a place or a step means is in compile-values, compile-faces and compile-steps.

import { COLOURS, MATERIALS } from '../data/materials';
import { wrapUnknownKind } from '../schema/migrate';
import { ANGLE, DIMENSIONLESS, ExpressionError, LENGTH, dimEquals, evaluateSource, formatDimension, parameterNameRefusal, referencedNames, type Value as Num } from '../expr';
import { createsBody, writesBody } from '../graph/graph';
import { emptyDocument } from '../schema/empty-document';
import { kindProblems } from '../schema/kinds';
import type { BodyRecord, Configuration, Feature, Id, ModelDocument, Parameter } from '../schema/types';
import { OP_BY_NAME, OPS, OTHER_NAMES, SAME_STEP, closest } from './catalog';
import { parseProgram, type Fix, type Program, type SourceSpan, type Statement, type Value } from './syntax';
import { type CompileOptions, type Compiled, type StepBase, CompileFailure, type Bound, titleOf, unitHint, LOOKS, ORIGINS } from './compile-types';
import { Steps } from './compile-steps';
export { bodyMap, titleOf, type Bound, type Compiled, type CompileOptions, type Expected, type Len, type SheetMark, type SheetView } from './compile-types';
export { intoBody, onFace } from './compile-steps';

export class Compiler extends Steps {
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
    // What a gear does to a rack depends on what carries the gear, so gears(...) is read last, wherever it stands.
    const isGears = (s: Statement): boolean => s.value.t === 'call' && s.value.path.length === 1 && s.value.path[0]!.name === 'gears';
    for (const st of [...statements.filter((s) => !isGears(s)), ...statements.filter(isGears)]) {
      if (st.kind === 'param') continue;
      this.here = st.span;
      const n = this.features.length;
      if (!this.guard(() => this.top(st)) && st.name) this.broken.add(st.name.name);
      else if (this.features.length > n && st.name) this.steps.set(st.name.name, st);
    }
    this.closeLoops();
  }

  /** Gives a param another name everywhere, when its own name is taken by the language. `floor(x)` stays the function. */
  protected otherName(name: string): Fix | undefined {
    const to = [`${name}_size`, `${name}_value`].find((n) => !new RegExp(`\\b${n}\\b`).test(this.source));
    const code = this.source.replace(/#[^\n]*|"[^"\n]*"/g, (m) => ' '.repeat(m.length));
    // As a number with a unit ("5 mm") or the name of a setting the word means something else, and nothing is changed.
    const uses = [...code.matchAll(new RegExp(`\\b${name}\\b`, 'g'))].filter((m) => !/^\s*\(/.test(code.slice(m.index + name.length)));
    if (!to || uses.some((m) => /[\d.]\s*$/.test(code.slice(0, m.index)) || /^\s*:/.test(code.slice(m.index + name.length)))) return undefined;
    return { edits: uses.map((m) => ({ span: { start: m.index, end: m.index + name.length }, text: to })), says: `the param '${name}' is now called '${to}', because ${name} has a meaning of its own` };
  }

  protected readonly pending = new Map<string, Statement>();
  protected readonly evaluating: string[] = [];

  /** Params may read each other in any order; each is evaluated when first needed. */
  protected param(st: Statement): void {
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
  protected selection(st: Statement, written: Value): boolean {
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

  protected freeName(id: string): string {
    let k = 2;
    while (this.features.some((f) => f.id === `${id}_${k}`) || this.broken.has(`${id}_${k}`) || this.selections.has(`${id}_${k}`)) k++;
    return `${id}_${k}`;
  }

  protected nameIsFree(id: string, span: SourceSpan): void {
    if (this.features.some((f) => f.id === id) || this.broken.has(id) || this.selections.has(id) || this.joints.some((j) => j.id === id)) this.fail('DUPLICATE_NAME', `'${id}' is already the name of a step above`, span, `Every step has its own name: write ${this.freeName(id)} = ... here. A step that changes a body, such as a cut, a pattern or a move, does not rename it: the body is still '${this.bodies.get(id) ?? id}' for the steps below. If this is a new version of the step above, remove the old one.`);
    if (ORIGINS.includes(id) || ['X', 'Y', 'Z', 'true', 'false'].includes(id)) this.fail('RESERVED_NAME', `'${id}' already has a meaning`, span);
  }

  /** A hole on circles that all have one size, with no diameter of its own: the size is the one that was drawn. */
  protected drawnSize(v: Extract<Value, { t: 'call' }>, sketch: string): Fix | undefined {
    const st = this.all.find((s) => s.name?.name === sketch);
    const text = st ? this.words(st.span).replace(/#[^\n]*/g, '') : '';
    const sizes = new Set([...text.matchAll(/\bcircle\([^\n]*?\bdiameter:\s*([^,()\n]+)/g)].map((m) => m[1]!.trim()));
    const last = v.args.at(-1);
    if (sizes.size !== 1 || /\bradius:|\bcircle\((?![^\n]*diameter:)/.test(text) || !last) return undefined;
    return { edits: [{ span: { start: last.value.span.end, end: last.value.span.end }, text: `, diameter: ${[...sizes][0]!}` }], says: `the hole on '${sketch}' got the diameter of the circles drawn there, ${[...sizes][0]!}` };
  }

  /** A hole is drilled at points. A sketch of circles is cut out with an extrude, and the error says so. */
  protected drillsPoints(v: Extract<Value, { t: 'call' }>): void {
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

  /** Another word for a step, when it takes the same settings here. */
  protected sameStep(op: string, v: Extract<Value, { t: 'call' }>): string {
    const same = SAME_STEP[op];
    return same !== undefined && v.args.every((x) => !x.name || OP_BY_NAME.get(same)!.args.some((y) => y.name === x.name!.name)) ? same : op;
  }

  protected top(st: Statement): void {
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
      const [subject, verb] = v.path;
      const meant = verb && v.path.length === 2 ? OP_BY_NAME.get(verb.name) : undefined;
      if (subject && verb && meant && !['shape', 'constraint', 'select'].includes(meant.group)) {
        const open = this.source.indexOf('(', verb.span.end);
        const fix = { edits: [{ span: { start: subject.span.start, end: open + 1 }, text: `${verb.name}(${this.source.slice(subject.span.start, subject.span.end)}${v.args.length > 0 ? ', ' : ''}` }], says: `${subject.name}.${verb.name}(...) was written as ${verb.name}(${subject.name}, ...)` };
        this.fail('UNKNOWN_STEP', `there is no step called '${op}'`, subject.span, `What it works on goes inside the brackets: ${verb.name}(${subject.name}, ...).`, open < 0 || v.args.length === 0 ? undefined : fix);
      }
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
  protected raw(st: Statement, b: Bound): void {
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
    if (f.kind === 'sketch') this.sketches.set(f.id, { id: f.id, entities: [...f.entities], extra: [...(f.extraEntities ?? [])], constraints: [...f.constraints], groups: new Map(), guesses: new Map(), sizes: new Map(), onFace: f.plane.kind === 'face', gears: new Map(), racks: new Map(), pulleys: new Map(), worms: new Map(), turns: new Map(), frame: this.frameOf(f.plane) });
    const body = createsBody(f) ? f.id : writesBody(f);
    if (body !== undefined) this.bodies.set(f.id, body);
  }

  protected setting(op: string, st: Statement, b: Bound, block?: readonly Statement[]): void {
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
        this.shows.set(st, id);
        this.names.push(st);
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
        const [material, color, bought] = [b.get('material'), b.get('color'), b.get('bought')];
        if (!material && !color && !bought) this.fail('MISSING_SETTING', 'look needs material:, color: or bought:', st.span, 'Such as look(lid, material: petg, color: orange).');
        if (this.looks.has(body)) this.fail('DUPLICATE_NAME', `the look of '${body}' is given twice`, st.span, 'Keep one of the two lines.');
        const hex = color?.t === 'str' && /^#[0-9a-f]{6}$/i.test(color.value) ? color.value.toLowerCase() : undefined;
        this.looks.set(body, { ...(material ? { material: this.word(material, Object.keys(MATERIALS)) } : {}), ...(color ? { color: hex ?? COLOURS[this.word(color, [...Object.keys(COLOURS), '"#rrggbb"'])]! } : {}), ...(bought ? { bought: this.string(bought) } : {}), span: st.span });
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
  return { document: c.document(options.id ?? 'doc-untitled'), diagnostics, ok: !diagnostics.some((d) => d.severity === 'error'), program: { ...program, statements: c.all }, steps: c.steps, params: c.params, names: [...c.names].sort((a, b) => a.span.start - b.span.start), shows: c.shows, expected: c.expected, joints: [...c.joints].sort((a, b) => a.span.start - b.span.start), exploded: c.exploded, looks: c.looks, sheet: c.sheet, guesses: c.guesses, sizes: c.sizes, wheels: c.wheels };
}
