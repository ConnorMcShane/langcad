// One model, two hands (ADR-019). The program text is the model. When a person edits in the app, the change arrives as the next
// feature history; `reconcile` writes it into the program and touches only the statements that changed. Comments, layout and
// short forms (rect, ring, edges(...)) of every other statement stay exactly as they were written.
//
// The result is checked: it is compiled again and compared with the history step by step. A step that does not come back the same
// is written out in full, and a step the language cannot say as a working step is kept in its stored form. So the text always
// says exactly what the app shows, and a model with errors still saves and opens.

import { compileProgram, type Compiled } from './compile';
import { mergeStep } from './merge-step';
import { printFeature, printModel, printParam, printVariant, rawParam, rawStep } from './print';
import { createsBody } from '../graph/graph';
import type { Configuration, Feature, ModelDocument, Parameter, SketchConstraint, SketchFeature } from '../schema/types';
import type { SourceSpan, Statement } from './syntax';
import { fmt, type GearShape, type PulleyShape } from './sketch';
import { quoteName, type Value } from './syntax';

/** Two stored numbers closer than this are one place (mm). */
const SAME = 1e-5;

/** Compares two stored values. Numbers match within SAME; false and absent are one; `undefined` is absent. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < SAME;
  if ((a === undefined || a === false) && (b === undefined || b === false)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((x, i) => same(x, (b as unknown[])[i]));
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => same(x[k], y[k]));
}

/** What a step means, without what the program leaves to the engine: measured fingerprints, list order in a sketch, a rule's text. */
function meaning(f: Feature, guesses: ReadonlyMap<string, SourceSpan> | undefined): unknown {
  const walk = (v: unknown, key?: string): unknown => {
    if (Array.isArray(v)) return v.map((x) => walk(x));
    if (typeof v !== 'object' || v === null) return v;
    const o = v as Record<string, unknown>;
    if ('fingerprint' in o && 'featureId' in o) {
      const { fingerprint: _f, key: text, ...rest } = o;
      const query = o.query as { kind?: string; near?: unknown; nearBy?: unknown } | undefined;
      if (query?.kind !== 'select') return { ...rest, key: text };
      // The nearest is one, whether the step takes one or a list.
      return { ...rest, ...(query.near || query.nearBy ? { cardinality: 'one' } : {}), query: walk(query) };
    }
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) {
      // What a rule's formula gave last is not part of what the rule says.
      if (o.kind === 'select' && ((k === 'near' && o.nearBy) || (k === 'radius' && o.radiusBy))) continue;
      if (k === 'join' && key === 'spec' && x === true) continue;
      if (k === 'suppressionOverrides') continue;
      out[k] = walk(x, k);
    }
    return out;
  };
  if (f.kind !== 'sketch') return walk(f);
  const entities = [...f.entities]
    .sort((p, q) => (p.id < q.id ? -1 : 1))
    // A place that follows from stated sizes is the solver's, not the program's.
    .map((e) => (!guesses || guesses.has(e.id) ? e : e.kind === 'point' ? { ...e, x: 0, y: 0 } : e.kind === 'circle' ? { ...e, radius: 0 } : e));
  return walk({ ...f, entities, extraEntities: f.extraEntities ?? [] });
}

export function sameFeature(a: Feature, b: Feature, guesses?: ReadonlyMap<string, SourceSpan>): boolean {
  return same(meaning(a, guesses), meaning(b, guesses));
}

/**
 * Moves guesses in the text to where the sketch has its points now. A drag or a solve changes only places, so only those numbers
 * change in the program: the rest of the sketch keeps its form and comments.
 */
function moveGuesses(source: string, c: Compiled, doc: ModelDocument): string {
  const edits: { span: SourceSpan; text: string }[] = [];
  for (const f of doc.features) {
    const guesses = f.kind === 'sketch' ? c.guesses.get(f.id) : undefined;
    const old = c.document.features.find((x) => x.id === f.id);
    if (f.kind !== 'sketch' || old?.kind !== 'sketch' || !guesses) continue;
    for (const e of f.entities) {
      const span = guesses.get(e.id);
      const was = old.entities.find((x) => x.id === e.id);
      if (!span || !was || same(e, was)) continue;
      if (e.kind === 'point') edits.push({ span, text: `(${fmt(e.x)}, ${fmt(e.y)})` });
      else if (e.kind === 'circle') edits.push({ span, text: fmt(e.radius) });
    }
  }
  return edits.sort((a, b) => b.span.start - a.span.start).reduce((t, e) => t.slice(0, e.span.start) + e.text + t.slice(e.span.end), source);
}

function sameParam(a: Parameter, b: Parameter): boolean {
  return a.name === b.name && a.expr === b.expr && a.kind === b.kind && same(a.min, b.min) && same(a.max, b.max) && same(a.step, b.step) && a.comment === b.comment && same(a.scope, b.scope);
}

/** Overrides by parameter name. */
function variantMeaning(doc: ModelDocument, c: Configuration): unknown {
  const nameOf = new Map(doc.parameters.map((p) => [p.id, p.name]));
  return { id: c.id, name: c.name, active: doc.activeConfigurationId === c.id, set: Object.fromEntries(Object.entries(c.parameterOverrides).filter(([k]) => nameOf.has(k)).map(([k, v]) => [nameOf.get(k)!, v])), off: Object.entries(c.suppressionOverrides).filter(([k]) => doc.features.some((f) => f.id === k)).sort() };
}

/** The variants a program must state: all but an untouched base that is shown. */
function statedVariants(doc: ModelDocument): Configuration[] {
  return doc.configurations.filter((c) => c.id !== 'default' || Object.keys(c.parameterOverrides).length > 0 || Object.keys(c.suppressionOverrides).length > 0);
}

const visibleBodies = (doc: ModelDocument): { id: string; name: string; visible: boolean }[] =>
  doc.features.filter(createsBody).map((f) => {
    const b = doc.bodies.find((x) => x.id === f.id);
    return { id: f.id, name: b?.name ?? f.name, visible: b?.visible ?? true };
  });

function rollbackOf(doc: ModelDocument): string | null {
  return doc.rollbackFeatureId === doc.features.at(-1)?.id ? null : doc.rollbackFeatureId;
}

export interface Difference {
  readonly params: ReadonlySet<string>;
  readonly features: ReadonlySet<string>;
  readonly other: boolean;
}

/**
 * The history without the places of labels that the program has no words for: those of the sizes in a rect(...) or a grid(...). A label
 * that is dragged out of the way changes nothing of the part, so the shape is not written out for it.
 */
function withoutLabels(c: Compiled, doc: ModelDocument): ModelDocument {
  const silent = (f: Feature, k: SketchConstraint): boolean => k.labelOffset !== undefined && c.sizes.get(f.id)?.get(k.id)?.labelled === false;
  if (!doc.features.some((f) => f.kind === 'sketch' && f.constraints.some((k) => silent(f, k)))) return doc;
  return { ...doc, features: doc.features.map((f) => (f.kind !== 'sketch' ? f : { ...f, constraints: f.constraints.map((k) => { if (!silent(f, k)) return k; const { labelOffset: _, ...rest } = k; return rest; }) })) };
}

/** The same steps with the labels where the person has put them. */
function withLabels(doc: ModelDocument, from: ModelDocument): ModelDocument {
  const placed = new Map(from.features.flatMap((f) => (f.kind === 'sketch' ? f.constraints.flatMap((k) => (k.labelOffset ? [[`${f.id}/${k.id}`, k.labelOffset] as const] : [])) : [])));
  if (placed.size === 0) return doc;
  return { ...doc, features: doc.features.map((f) => (f.kind !== 'sketch' ? f : { ...f, constraints: f.constraints.map((k) => (placed.has(`${f.id}/${k.id}`) ? { ...k, labelOffset: placed.get(`${f.id}/${k.id}`)! } : k)) })) };
}

/** What a compiled program and a history do not share. Empty sets and `other: false` when they are one model. */
export function differences(c: Compiled, given: ModelDocument): Difference {
  const doc = withoutLabels(c, given);
  const p = new Map(c.document.parameters.map((x) => [x.name, x]));
  const f = new Map(c.document.features.map((x) => [x.id, x]));
  const params = new Set(doc.parameters.filter((x) => !p.has(x.name) || !sameParam(x, p.get(x.name)!)).map((x) => x.name));
  const features = new Set(doc.features.filter((x) => !f.has(x.id) || !sameFeature(x, f.get(x.id)!, c.guesses.get(x.id))).map((x) => x.id));
  const d = c.document;
  const other =
    d.name !== doc.name ||
    d.displayLengthUnit !== doc.displayLengthUnit ||
    d.parameters.map((x) => x.name).join() !== doc.parameters.map((x) => x.name).join() ||
    d.features.map((x) => x.id).join() !== doc.features.map((x) => x.id).join() ||
    rollbackOf(d) !== rollbackOf(doc) ||
    !same(visibleBodies(d), visibleBodies(doc)) ||
    !same(statedVariants(d).map((v) => variantMeaning(d, v)), statedVariants(doc).map((v) => variantMeaning(doc, v)));
  return { params, features, other };
}

const nothing = (d: Difference): boolean => d.params.size === 0 && d.features.size === 0 && !d.other;

/** A statement's own text in the program: its comments above, and a comment on its last line. */
interface Piece {
  readonly lead: string;
  readonly text: string;
  readonly tail: string;
}

function pieces(source: string, statements: readonly Statement[]): { of: Map<Statement, Piece>; end: string } {
  const of = new Map<Statement, Piece>();
  let at = 0;
  for (const s of statements) {
    // The space before a comment belongs to the comment, also when the statement reaches up to it.
    const text = source.slice(s.span.start, s.span.end).trimEnd();
    const end = s.span.start + text.length;
    const rest = /^[ \t]*(#|\/\/)[^\n]*/.exec(source.slice(end))?.[0] ?? '';
    of.set(s, { lead: source.slice(at, s.span.start), text, tail: rest });
    at = Math.max(s.span.end, end + rest.length);
  }
  return { of, end: source.slice(at) };
}

/** The comments and empty lines above a statement, as they were written. It ends at the statement's line. */
function lead(text: string, blank: boolean): string {
  const lines = text.split('\n').map((l) => l.trim());
  // What stands before the statement in its own line is space, and the line before the first break is the end of the statement above.
  const own = lines.slice(lines[0] === '' ? 1 : 0, lines.at(-1) === '' ? -1 : undefined);
  return `${blank && own[0] !== '' ? '\n' : ''}${own.map((l) => `${l}\n`).join('')}`;
}

/** The steps that differ and do not name another step that differs. The first one is always among them. */
function causesOf(doc: ModelDocument, differ: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const f of doc.features) {
    if (!differ.has(f.id)) continue;
    const words = JSON.stringify(f).match(/[A-Za-z0-9_-]+/g) ?? [];
    if (out.length === 0 || !words.some((w) => w !== f.id && differ.has(w))) out.push(f.id);
  }
  return out;
}

/**
 * What else changes when a person changes something. Some places and counts are worked out as the program is read: the wheel of a
 * worm, the pulley at the end of a belt, the teeth of a gear. So the change is written into the text, and the text is read again.
 * Undefined when nothing follows, or when the change cannot be written as it was meant: then the history stays as it was edited.
 */
export function follow(source: string, given: ModelDocument): { readonly source: string; readonly document: ModelDocument } | undefined {
  const before = compileProgram(source, { id: given.id });
  if (!before.ok) return undefined;
  const more = following(source, before, withoutLabels(before, given));
  return more && { source: more.source, document: withLabels(more.document, given) };
}

function following(source: string, before: Compiled, edited: ModelDocument): { readonly source: string; readonly document: ModelDocument } | undefined {
  const alone = onTheirOwn(source, before, edited);
  if (alone !== undefined) return alone;
  const old = before;
  const asked = differences(old, edited);
  if (asked.params.size === 0 && asked.features.size === 0) return undefined;
  const sized = asked.params.size === 0 && !asked.other ? withSizes(source, old, edited, asked.features) : undefined;
  if (sized) return sized;
  const text = assemble(source, old, edited, asked.features, asked.params, new Set(), new Set(), new Set());
  const now = compileProgram(text, { id: edited.id });
  if (!now.ok) return undefined;
  const left = differences(now, edited);
  if (left.features.size === 0 || left.other || left.params.size > 0 || [...left.features].some((id) => asked.features.has(id))) return undefined;
  const own = inOwnWords(source, old, now.document, asked.features, (words) => assemble(source, old, edited, asked.features, asked.params, new Set(), new Set(), new Set(), words));
  return { source: own ?? text, document: now.document };
}

/** The size of a dimension, or undefined for a constraint without one. */
const sizeOf = (k: SketchConstraint['constraint'] | undefined): string | undefined => (k && 'value' in k ? k.value.expr : undefined);

/** The dimensions of a sketch that are said in one place of the text, such as the holes of a grid: each with all of its kind. */
export function sizesTogether(source: string, sketch: string): ReadonlyMap<string, readonly string[]> {
  const byPlace = new Map<number, string[]>();
  for (const [id, { span }] of compileProgram(source).sizes.get(sketch) ?? []) byPlace.set(span.start, [...(byPlace.get(span.start) ?? []), id]);
  return new Map([...byPlace.values()].filter((ids) => ids.length > 1).flatMap((ids) => ids.map((id) => [id, ids] as const)));
}

/**
 * Sizes that were changed in a sketch, written where the program says them. A shape such as rect(...) or grid(...) keeps its form, and
 * what it says goes on being so: a rect stays about its center, and all the copies of a grid get the new size. What else was changed
 * in the same visit to the sketch is written after that. Undefined when no size was changed, or when one has no place in the text.
 */
function withSizes(source: string, c: Compiled, edited: ModelDocument, changed: ReadonlySet<string>): { readonly source: string; readonly document: ModelDocument } | undefined {
  const base = moveGuesses(source, c, edited);
  const old = base === source ? c : compileProgram(base, { id: edited.id });
  const texts = new Map<number, { span: SourceSpan; text: string }>();
  /** The edited sketches with their old sizes. */
  const before = new Map<string, SketchFeature>();
  for (const id of changed) {
    const [was, now] = [old.document, edited].map((d) => d.features.find((f) => f.id === id));
    if (was?.kind !== 'sketch' || now?.kind !== 'sketch') return undefined;
    const kept = new Map(was.constraints.map((k) => [k.id, k]));
    const constraints: SketchConstraint[] = [];
    for (const k of now.constraints) {
      const [from, to] = [sizeOf(kept.get(k.id)?.constraint), sizeOf(k.constraint)];
      if (from === undefined || to === undefined || from === to) {
        constraints.push(k);
        continue;
      }
      const span = old.sizes.get(id)?.get(k.id)?.span;
      if (!span || (texts.get(span.start)?.text ?? to) !== to) return undefined;
      texts.set(span.start, { span, text: to });
      constraints.push({ ...k, constraint: { ...k.constraint, value: { expr: from } } } as SketchConstraint);
    }
    before.set(id, { ...now, constraints });
  }
  if (texts.size === 0) return undefined;
  const written = [...texts.values()].sort((a, b) => b.span.start - a.span.start).reduce((t, { span, text }) => t.slice(0, span.start) + text + t.slice(span.start + t.slice(span.start, span.end).trimEnd().length), base);
  const now = compileProgram(written, { id: edited.id });
  if (!now.ok || differences(now, edited).other) return undefined;
  let more = false;
  const features = now.document.features.map((f): Feature => {
    const sketch = before.get(f.id);
    const was = old.document.features.find((x) => x.id === f.id);
    if (!sketch || was?.kind !== 'sketch' || f.kind !== 'sketch' || sameFeature(sketch, was, old.guesses.get(f.id))) return f;
    more = true;
    // What was not touched is what the text says now. The rest is as it was edited.
    const [then, says] = [was, f].map((x) => new Map(x.constraints.map((k) => [k.id, k])));
    return { ...sketch, constraints: sketch.constraints.map((k) => (then!.has(k.id) && says!.has(k.id) && same(k, then!.get(k.id)) ? says!.get(k.id)! : k)) };
  });
  const document = { ...now.document, features };
  return { source: more ? reconcile(written, document) : written, document };
}

/** The settings that a wheel with its own place says anew, or has no use for. */
const PLACED_BY = new Set(['meets', 'toward', 'belt', 'module', 'pressure']);

/**
 * The program with every gear and pulley whose partner was deleted in its own place: `center:` and what it had from the partner, in
 * place of `meets:`. So it stays a gear, with teeth and a size to change. Undefined when there is none.
 */
function onTheirOwn(source: string, c: Compiled, doc: ModelDocument): { readonly source: string; readonly document: ModelDocument } | undefined {
  const left = new Set(doc.features.map((f) => f.id));
  const edits: { span: SourceSpan; text: string }[] = [];
  const changed = new Set<string>();
  for (const [id, step] of c.steps) {
    const drawn = c.wheels.get(id);
    if (!drawn || !left.has(id) || step.value.t !== 'call') continue;
    for (const s of step.value.block ?? []) {
      const call = s.value;
      if (call.t !== 'call' || !s.name) continue;
      const partner = call.args.find((a) => a.name?.name === 'meets')?.value;
      if (partner?.t !== 'ref' || left.has(partner.path[0]!.name) || !c.steps.has(partner.path[0]!.name)) continue;
      const own = ownPlace(call, drawn.gears.get(s.name.name), drawn.pulleys.get(s.name.name));
      if (own === undefined) continue;
      const kept = call.args.filter((a) => !PLACED_BY.has(a.name?.name ?? '')).map((a) => source.slice(a.name?.span.start ?? a.value.span.start, a.value.span.end));
      changed.add(id);
      edits.push({ span: call.span, text: `${call.path[0]!.name}(${[own, ...kept].join(', ')})` });
    }
  }
  if (edits.length === 0) return undefined;
  const text = edits.sort((a, b) => b.span.start - a.span.start).reduce((t, e) => t.slice(0, e.span.start) + e.text + t.slice(e.span.end), source);
  const now = compileProgram(text, { id: doc.id });
  const was = new Map(c.document.features.map((f) => [f.id, f]));
  // A sketch that was itself edited in the same step keeps the edit.
  if (!now.ok || doc.features.some((f) => changed.has(f.id) && !sameFeature(f, was.get(f.id)!, c.guesses.get(f.id)))) return undefined;
  const document: ModelDocument = { ...doc, features: doc.features.map((f) => (changed.has(f.id) ? now.document.features.find((x) => x.id === f.id)! : f)) };
  return { source: reconcile(text, document), document };
}

function ownPlace(call: Extract<Value, { t: 'call' }>, gear: GearShape | undefined, pulley: PulleyShape | undefined): string | undefined {
  const at = (s: GearShape['center']): string => `center: (${s[0].text}, ${s[1].text})`;
  const deg = (a: number): string => `${fmt((a * 180) / Math.PI)} deg`;
  if (call.path[0]!.name === 'pulley' && pulley) return at(pulley.center);
  // The wheel of a worm has teeth that no other gear has.
  if (call.path[0]!.name !== 'gear' || !gear || gear.worm) return undefined;
  const usual = Math.abs(gear.pressure - (20 * Math.PI) / 180) < 1e-9;
  return [
    at(gear.center),
    `module: ${gear.module.text}`,
    ...(Math.abs(gear.start) > 1e-9 ? [`start: ${deg(gear.start)}`] : []),
    ...(usual ? [] : [`pressure: ${deg(gear.pressure)}`]),
    ...(Math.abs(gear.helix) > 1e-9 ? [`helix: ${deg(gear.helix)}`] : []),
  ].join(', ');
}

/**
 * The same program with its changed steps in the words they were written in, as far as they still fit (merge-step.ts). Undefined when
 * no step can be, or when the text would then say something else than `doc`.
 */
function inOwnWords(base: string, old: Compiled, doc: ModelDocument, changed: Iterable<string>, write: (own: ReadonlyMap<string, string>) => string): string | undefined {
  const own = new Map<string, string>();
  for (const id of changed) {
    const statement = old.steps.get(id);
    const was = old.document.features.find((f) => f.id === id);
    const now = doc.features.find((f) => f.id === id);
    if (!statement || !was || !now || was.kind !== now.kind) continue;
    const text = mergeStep(base.slice(statement.span.start, statement.span.end).trimEnd(), printFeature(old.document, was).trimEnd(), printFeature(doc, now).trimEnd());
    if (text !== undefined) own.set(id, text);
  }
  const fits = (words: ReadonlyMap<string, string>): string | undefined => {
    const text = write(words);
    const c = compileProgram(text, { id: doc.id });
    return c.ok && nothing(differences(c, doc)) ? text : undefined;
  };
  if (own.size === 0) return undefined;
  const all = fits(own);
  if (all !== undefined || own.size === 1 || own.size > 8) return all;
  // One of them does not fit: the others may.
  const good = new Map<string, string>();
  for (const [id, text] of own) if (fits(new Map([...good, [id, text]])) !== undefined) good.set(id, text);
  return good.size > 0 ? fits(good) : undefined;
}

/** The program for a history, written into `base` with as few changed statements as possible. */
export function reconcile(start: string | null, given: ModelDocument): string {
  let base = start;
  let old = base === null ? null : compileProgram(base, { id: given.id });
  const doc = old ? withoutLabels(old, given) : given;
  if (base !== null && old) {
    const moved = moveGuesses(base, old, doc);
    if (moved !== base) {
      base = moved;
      old = compileProgram(moved, { id: doc.id });
    }
  }
  const first = old ? differences(old, doc) : null;
  if (base !== null && old?.ok && first && nothing(first)) return base;

  // With a changed param, steps may differ only because they follow from it: the param is written first, and then what still differs.
  const printed = new Set<string>(first ? (first.params.size > 0 ? [] : [...first.features]) : doc.features.map((f) => f.id));
  const printedParams = new Set<string>(first ? [...first.params] : doc.parameters.map((p) => p.name));
  const raw = new Set<string>();
  const rawParams = new Set<string>();
  /** Lines that only name something, or join bodies, and that no longer fit the history. */
  const dropped = new Set<Statement>();
  // Each round can only move a statement from kept to written out to stored form, so this ends.
  for (let round = 0; round < 5 + 2 * doc.features.length + (old?.names.length ?? 0); round++) {
    const text = assemble(base, old, doc, printed, printedParams, raw, rawParams, dropped);
    const now = compileProgram(text, { id: doc.id });
    // A name for a face that is gone, or a joint of a body that is gone, would be an error. Only those lines go: the steps that used a
    // name are then written out.
    if (old && !now.ok) {
      const wrong = now.diagnostics.filter((x) => x.severity === 'error').map((x) => now.program.statements.find((s) => s.span.start <= x.span.start && x.span.start < s.span.end));
      const words = (s: Statement, from: string): string => from.slice(s.span.start, s.span.end);
      const kept = old.names.filter((s) => !dropped.has(s));
      const gone = kept.filter((s) => wrong.some((w) => w && words(w, text) === words(s, base ?? '')));
      // A step written out in full that is not understood is kept in its stored form, and the other lines have nothing to do with it.
      const unread = doc.features.filter((f) => printed.has(f.id) && !raw.has(f.id) && wrong.some((w) => w !== undefined && (w === now.steps.get(f.id) || w.name?.name === f.id))).map((f) => f.id);
      if (gone.length === 0 && unread.length > 0) {
        for (const id of unread) raw.add(id);
        continue;
      }
      const drop = gone.length > 0 ? gone : kept;
      if (drop.length > 0) {
        for (const s of drop) dropped.add(s);
        continue;
      }
    }
    const d = differences(now, doc);
    if (nothing(d)) {
      if (base === null || !old) return text;
      const own = (without: ReadonlySet<Statement>): string | undefined => inOwnWords(base, old, doc, [...printed].filter((id) => !raw.has(id)), (words) => assemble(base, old, doc, printed, printedParams, raw, rawParams, without, words));
      // In its own words a gear is a gear again, so a line that was dropped because it needs one may fit after all.
      return (dropped.size > 0 ? own(new Set()) : undefined) ?? own(dropped) ?? text;
    }
    if (d.features.size === 0 && d.params.size === 0) break;
    if (d.params.size > 0) {
      for (const n of d.params) (printedParams.has(n) ? rawParams : printedParams).add(n);
      continue;
    }
    // A step that names another step that differs may only follow from it. The others are causes, and all of them move at once:
    // one in each round would make a long model with many such steps very slow to save.
    const causes = causesOf(doc, d.features).filter((id) => !raw.has(id));
    if (causes.length === 0) break;
    for (const id of causes) (printed.has(id) ? raw : printed).add(id);
  }
  // Never a text that says something else than the model. The caller keeps the model itself when this happens.
  throw new Error('this model cannot be written as program text');
}

function assemble(base: string | null, old: Compiled | null, doc: ModelDocument, printed: ReadonlySet<string>, printedParams: ReadonlySet<string>, raw: ReadonlySet<string>, rawParams: ReadonlySet<string>, dropped: ReadonlySet<Statement>, reworded?: ReadonlyMap<string, string>): string {
  const src = base !== null && old ? pieces(base, old.program.statements) : null;
  let out = '';
  const put = (st: Statement | undefined, fresh: string | null, blank: boolean): void => {
    const p = st && src?.of.get(st);
    if (p && fresh === null) out += `${lead(p.lead, false)}${p.text}${p.tail}\n`;
    else out += `${lead(p?.lead ?? '', !p && blank && out !== '')}${fresh ?? ''}${p?.tail ?? ''}\n`;
  };
  const find = (op: string): Statement | undefined => old?.program.statements.find((s) => s.kind === 'step' && s.value.t === 'call' && s.value.path[0]!.name === op);

  const model = find('model');
  put(model, model && old!.document.name === doc.name && old!.document.displayLengthUnit === doc.displayLengthUnit ? null : printModel(doc), false);
  const putParam = (p: Parameter, blank: boolean): void => put(old?.params.get(p.name), rawParams.has(p.name) ? rawParam(p) : printedParams.has(p.name) ? printParam(p) : null, blank);
  // A param that was written further down, beside the step it is for, stays there. The order of the params stays the order of the text.
  const firstStep = Math.min(...[...(old?.steps.values() ?? [])].map((s) => s.span.start));
  const spots = doc.parameters.map((p) => old?.params.get(p.name)?.span.start);
  let top = doc.parameters.length;
  while (top > 0 && spots[top - 1] !== undefined && spots[top - 1]! > firstStep && (top === doc.parameters.length || spots[top - 1]! < spots[top]!)) top--;
  doc.parameters.slice(0, top).forEach((p, i) => putParam(p, i === 0));
  const later = doc.parameters.slice(top);
  /** The params that stand before this place in the text, or that these words name, with all before them. */
  const putLater = (before: number, words = ''): void => {
    while (later.length > 0 && (old!.params.get(later[0]!.name)!.span.start < before || later.some((p) => new RegExp(`\\b${p.name}\\b`).test(words)))) putParam(later.shift()!, false);
  };
  const shown = new Map(visibleBodies(doc).map((b) => [b.id, b]));
  const show = (b: { readonly id: string; readonly name: string; readonly visible: boolean }): string | undefined => {
    const own = b.name !== doc.features.find((x) => x.id === b.id)!.name;
    return own || !b.visible ? `show(${quoteName(b.id)}${own ? `, name: ${JSON.stringify(b.name)}` : ''}${b.visible ? '' : ', visible: false'})` : undefined;
  };
  // A line that names or hides a body stays as it was written while it still says what is so. Else its last line is written anew.
  const lastShow = new Map([...(old?.shows ?? [])].filter(([s]) => !dropped.has(s)).map(([s, id]) => [id, s]));
  const anew = new Map<Statement, string>();
  const waiting = (old?.names ?? []).filter((s) => {
    if (dropped.has(s)) return false;
    const id = old!.shows.get(s);
    if (id === undefined) return true;
    const b = shown.get(id);
    const was = old!.document.bodies.find((x) => x.id === id);
    if (b && was && was.name === b.name && was.visible === b.visible) return true;
    const line = b && lastShow.get(id) === s ? show(b) : undefined;
    if (line !== undefined) anew.set(s, line);
    return line !== undefined;
  });
  // A line about a step that was moved down, such as the attach of a screw, goes down with it: it follows the last step it names.
  const ahead = new Set(doc.features.map((f) => f.id));
  const held: Statement[] = [];
  const putName = (st: Statement): void => {
    const names = new Set((src!.of.get(st)!.text.match(/\w+/g) ?? []).filter((w) => w !== st.name?.name));
    if ([...names].some((w) => ahead.has(w) || held.some((h) => h !== st && h.name?.name === w))) {
      held.push(st);
      return;
    }
    putLater(st.span.start);
    put(st, anew.get(st) ?? null, false);
  };
  for (const f of doc.features) {
    const own = old?.steps.get(f.id);
    while (own && waiting[0] && waiting[0].span.start < own.span.start) putName(waiting.shift()!);
    const fresh = raw.has(f.id) ? rawStep(f) : printed.has(f.id) || !old?.steps.has(f.id) ? (reworded?.get(f.id) ?? printFeature(doc, f)) : null;
    putLater(own?.span.start ?? 0, fresh ?? '');
    put(own, fresh, true);
    ahead.delete(f.id);
    for (const st of held.splice(0)) putName(st);
    if (rollbackOf(doc) === f.id) out += '\nrollback()\n';
  }
  for (const st of waiting) putName(st);
  putLater(Infinity);
  const shows = [...shown.values()].flatMap((b) => (lastShow.has(b.id) ? [] : (show(b) ?? [])));
  if (shows.length > 0) out += `\n${shows.join('\n')}\n`;
  for (const c of statedVariants(doc)) {
    const st = old?.program.statements.find((s) => s.name?.name === c.id && s.value.t === 'call' && s.value.path[0]!.name === 'variant');
    const before = old?.document.configurations.find((x) => x.id === c.id);
    put(st, st && before && same(variantMeaning(old!.document, before), variantMeaning(doc, c)) ? null : printVariant(doc, c), true);
  }
  const end = src?.end.trim();
  return end ? `${out}\n${end}\n` : out;
}

/** A whole history as a program. */
export function printProgram(doc: ModelDocument): string {
  return reconcile(null, doc);
}

export { fmt };
