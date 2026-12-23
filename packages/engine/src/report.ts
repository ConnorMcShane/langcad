// What a build made, for whoever wrote the program (ADR-019): a language model, a person in the code pane, or a test. Facts only,
// all from the compiler, the solver and the kernel: every error at its place in the text, then sizes, volumes, holes and printing
// checks. No model decides here whether a part is valid.

import { positionOf, quoteName, type BodyState, type Compiled, type Diag, type FeatureState, type ModelDocument, type RegenResult, type TessellatedBody, type TrackedShape } from '@cad/document';

export interface BodyFacts3D {
  readonly id: string;
  readonly name: string;
  readonly visible: boolean;
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
  readonly volume?: number;
  readonly solids?: number;
  readonly faces: number;
  readonly edges: number;
  /** Flat faces square to an axis, as a program names them: which way each one looks and where it lies on that axis. */
  readonly flat: readonly { readonly name: string; readonly looks: string; readonly at: number }[];
  /** Round faces, grouped by axis and size: holes, bosses and rounded corners. */
  readonly round: readonly { readonly diameter: number; readonly along: string; readonly at: readonly (readonly [number, number, number])[] }[];
}

export interface PrintCheck {
  readonly ok: boolean;
  readonly name: string;
  readonly text: string;
}

export interface BuildReport {
  /** True when the program compiled and every step built. */
  readonly ok: boolean;
  readonly diagnostics: readonly Diag[];
  readonly steps: readonly { readonly id: string; readonly kind: string; readonly state: FeatureState['state'] | 'notCompiled' }[];
  readonly bodies: readonly BodyFacts3D[];
  readonly print: readonly PrintCheck[];
}

const n = (x: number, digits = 2): string => String(Number(x.toFixed(digits)) + 0);

/** A face as a program names it, or null when its name is not a short one. */
function faceName(key: string): string | null {
  // The pieces of a face that was cut in two share its name: a program cannot name one piece.
  const m = /^([^/(#]+)\/(cap|lat):([^/#]+)$/.exec(key.replace(/~\d+/g, ''));
  if (!m) return null;
  return m[2] === 'cap' ? `${quoteName(m[1]!)}.${m[3]}` : `${quoteName(m[1]!)}.side(${quoteName(m[3]!)})`;
}

/** The faces of a body as a program names them, for "it has these faces" hints. */
function faceNames(shape: TrackedShape): string[] {
  return [...new Set(shape.items.flatMap((i) => (i.kind === 'face' ? (faceName(i.key) ?? []) : [])))];
}

/** A stored reference in the words of a program. */
function spoken(ref: string): string {
  const parts = ref.split('&').map((k) => faceName(k));
  if (parts.some((x) => x === null)) return ref;
  return parts.length === 2 ? `edge(${parts.join(', ')})` : parts.join(' and ');
}

/** Where the wanted edge would be: which faces really meet the two that were named. A list of all faces only makes a model guess again. */
function edgeHint(shape: TrackedShape, ref: string): string | undefined {
  const pair = ref.split('&');
  if (pair.length !== 2) return undefined;
  const meets = new Map<string, Set<string>>();
  for (const i of shape.items) {
    const [a, b, more] = i.kind === 'edge' ? i.key.replace(/~\d+/g, '').replace(/#.*$/, '').split('&') : [];
    if (a === undefined || b === undefined || more !== undefined) continue;
    for (const [x, y] of [[a, b], [b, a]] as const) {
      const other = faceName(y);
      if (other !== null) meets.set(x, (meets.get(x) ?? new Set()).add(other));
    }
  }
  const lines = pair.map((k) => {
    const name = faceName(k) ?? k;
    const others = [...(meets.get(k) ?? [])];
    return others.length > 0 ? `${name} meets ${others.slice(0, 12).join(', ')}` : `there is no face ${name} now`;
  });
  return `These two faces have no edge together. ${lines.join('; ')}. Name one of these pairs, or first put the step that made the wrong face in its right place.`;
}

/** Which side of the part that is, seen from the front: a small model mixes up +Y and -Y. */
const AXES = [['X', 0], ['Y', 1], ['Z', 2]] as const;
const SIDE: Readonly<Record<string, string>> = { '+X': 'right', '-X': 'left', '+Y': 'back', '-Y': 'front', '+Z': 'up', '-Z': 'down' };

/** Saves a reader from working out which side of an outline became which face. */
function flatFaces(shape: TrackedShape): BodyFacts3D['flat'] {
  return shape.items.flatMap((i) => {
    const p = i.fingerprint;
    const name = i.kind === 'face' && p.geom === 'plane' && p.axis ? faceName(i.key) : null;
    const axis = name === null ? undefined : AXES.find(([, k]) => Math.abs(p.axis![k]) > 1 - 1e-6);
    return name !== null && axis ? [{ name, looks: `${p.axis![axis[1]] > 0 ? '+' : '-'}${axis[0]}`, at: p.centroid[axis[1]] }] : [];
  });
}

/** A face this much smaller than the largest of its step is a narrow side of it. */
const NARROW = 0.5;

/**
 * For a cut or hole that misses the body because its sketch lies on a narrow side of a plate: which side that is, and which faces are
 * the broad ones. Without this a model tries the other narrow sides one by one.
 */
function wrongFaceHint(doc: ModelDocument, f: ModelDocument['features'][number], result: Pick<RegenResult, 'bodies'>): string | undefined {
  const sketchId = /"sketchId":"([^"]+)"/.exec(JSON.stringify(f))?.[1];
  const sketch = doc.features.find((x) => x.id === sketchId);
  if (sketch?.kind !== 'sketch' || sketch.plane.kind !== 'face') return undefined;
  const { target, face } = sketch.plane;
  const name = faceName(face.key);
  const step = face.key.split('/')[0]!;
  const areas = new Map<string, { looks: string; area: number }>();
  for (const i of result.bodies.get(target)?.tracked.items ?? []) {
    const p = i.fingerprint;
    const own = i.kind === 'face' && p.geom === 'plane' && p.axis && i.key.startsWith(`${step}/`) ? faceName(i.key) : null;
    const axis = own === null ? undefined : AXES.find(([, k]) => Math.abs(p.axis![k]) > 1 - 1e-6);
    if (own === null || !axis) continue;
    areas.set(own, { looks: SIDE[`${p.axis![axis[1]] > 0 ? '+' : '-'}${axis[0]}`]!, area: (areas.get(own)?.area ?? 0) + (p.area ?? 0) });
  }
  const largest = Math.max(0, ...[...areas.values()].map((a) => a.area));
  const mine = name === null ? undefined : areas.get(name);
  if (name === null || !mine || mine.area >= NARROW * largest) return undefined;
  const broad = [...areas].filter(([, a]) => a.area >= NARROW * largest).map(([k, a]) => `${k} (looks ${a.looks})`);
  return `The sketch lies on ${name}, a narrow side of '${step}' that looks ${mine.looks}. The broad faces of '${step}' are ${broad.join(' and ')}. To go through '${step}' the short way, put the sketch on a broad face: sketch(on: ${broad[0]!.split(' (')[0]}).`;
}

/** A step that did not build, as a diagnostic at its statement. Null when it built, or only waits for another step. */
export function stepDiag(doc: ModelDocument, compiled: Pick<Compiled, 'steps'>, result: Pick<RegenResult, 'bodies'>, id: string, state: FeatureState): Diag | null {
  const span = compiled.steps.get(id)?.span ?? { start: 0, end: 0 };
  const f = doc.features.find((x) => x.id === id)!;
  switch (state.state) {
    case 'error': {
      const face = state.code === 'CUT_MISSES_BODY' || state.code === 'HOLE_MISSES_BODY' ? wrongFaceHint(doc, f, result) : undefined;
      const cause = face ?? (state.likelyCause && state.likelyCause !== state.message ? state.likelyCause : undefined);
      const places = state.constraintIds && state.constraintIds.length > 0 ? ` Constraints: ${state.constraintIds.join(', ')}.` : '';
      return { severity: 'error', code: state.code, message: `step '${id}' did not build: ${state.message}${places}`, span, ...(cause ? { hint: cause } : {}) };
    }
    case 'referenceIssue': {
      const target = 'target' in f && typeof f.target === 'string' ? f.target : undefined;
      const shape = target !== undefined ? result.bodies.get(target)?.tracked : undefined;
      const names = shape ? faceNames(shape) : [];
      const what = state.issues.map((i) => (i.state === 'lost' ? `nothing matches ${spoken(String(i.ref))}` : `${i.ref} matches ${i.candidates?.length ?? 'several'}, and one is needed`)).join('; ');
      const lost = state.issues.find((i) => i.state === 'lost');
      const edge = shape && lost ? edgeHint(shape, String(lost.ref)) : undefined;
      if (edge !== undefined) return { severity: 'error', code: 'REFERENCE', message: `step '${id}' did not build: ${what}`, span, hint: edge };
      return { severity: 'error', code: 'REFERENCE', message: `step '${id}' did not build: ${what}`, span, ...(names.length > 0 ? { hint: `'${target}' has these faces: ${names.slice(0, 24).join(', ')}${names.length > 24 ? ', ...' : ''}.` } : {}) };
    }
    case 'cycle':
      return { severity: 'error', code: 'CYCLE', message: `step '${id}' depends on itself: ${state.cycle.join(' -> ')}`, span };
    case 'unsupported':
      return { severity: 'error', code: 'UNSUPPORTED', message: `step '${id}' cannot be built here (${state.kind})`, span };
    case 'blocked':
    case 'ok':
    case 'suppressed':
    case 'rolledBack':
      return null;
  }
}

function roundFaces(shape: TrackedShape): BodyFacts3D['round'] {
  const groups = new Map<string, { diameter: number; along: string; at: Map<string, readonly [number, number, number]> }>();
  for (const i of shape.items) {
    const p = i.fingerprint;
    if (i.kind !== 'face' || p.geom !== 'cylinder' || p.radius === undefined || !p.axis) continue;
    const axis = AXES.find(([, k]) => Math.abs(p.axis![k]) > 1 - 1e-6);
    const along = axis?.[0] ?? `(${p.axis.map((x) => n(x)).join(', ')})`;
    const at = [...(p.location ?? p.centroid)] as [number, number, number];
    if (axis) at[axis[1]] = p.centroid[axis[1]];
    const key = `${n(p.radius, 3)}|${along}`;
    const g = groups.get(key) ?? { diameter: p.radius * 2, along, at: new Map() };
    g.at.set(at.map((x) => n(x)).join(), at);
    groups.set(key, g);
  }
  return [...groups.values()].map((g) => ({ diameter: g.diameter, along: g.along, at: [...g.at.values()] }));
}

function factsOf(doc: ModelDocument, id: string, b: BodyState): BodyFacts3D {
  const record = doc.bodies.find((x) => x.id === id);
  return {
    id,
    name: record?.name ?? id,
    visible: record?.visible ?? true,
    min: b.bounds.min,
    max: b.bounds.max,
    ...(b.volume !== undefined ? { volume: b.volume } : {}),
    ...(b.solids !== undefined ? { solids: b.solids } : {}),
    faces: b.tracked.items.filter((i) => i.kind === 'face').length,
    edges: b.tracked.items.filter((i) => i.kind === 'edge').length,
    flat: flatFaces(b.tracked),
    round: roundFaces(b.tracked),
  };
}

/** Faces steeper than this from upright need support when printed (degrees). */
const OVERHANG = 45;

/** Whether the visible bodies can be printed as they stand, with Z up. */
export function printChecks(bodies: readonly BodyFacts3D[], meshes: ReadonlyMap<string, TessellatedBody>): PrintCheck[] {
  const shown = bodies.filter((b) => b.visible);
  if (shown.length === 0) return [];
  const out: PrintCheck[] = [];
  const loose = shown.filter((b) => (b.solids ?? 1) !== 1);
  out.push({ ok: loose.length === 0, name: 'solid', text: loose.length === 0 ? 'every body is one closed solid' : loose.map((b) => `'${b.id}' is ${b.solids === 0 ? 'not a closed solid' : `${b.solids} separate pieces: parts of it do not touch`}`).join('; ') });
  const floor = Math.min(...shown.map((b) => b.min[2]));
  let bed = 0;
  let steep = 0;
  let worst: { at: [number, number, number]; area: number } | undefined;
  const limit = -Math.cos((OVERHANG * Math.PI) / 180) - 1e-3;
  for (const b of shown) {
    for (const f of meshes.get(b.id)?.faces ?? []) {
      let faceSteep = 0;
      const middle: [number, number, number] = [0, 0, 0];
      for (let i = 0; i + 2 < f.indices.length; i += 3) {
        const p = [0, 1, 2].map((k) => [0, 1, 2].map((c) => f.positions[f.indices[i + k]! * 3 + c]!));
        const u = p[1]!.map((x, c) => x - p[0]![c]!);
        const v = p[2]!.map((x, c) => x - p[0]![c]!);
        const c = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
        const len = Math.hypot(...c);
        if (len === 0) continue;
        const z = Math.max(...p.map((q) => q[2]!));
        if (c[2]! / len > limit) continue;
        if (z - floor < 0.01) bed += len / 2;
        else {
          faceSteep += len / 2;
          for (let k = 0; k < 3; k++) middle[k] = middle[k]! + ((p[0]![k]! + p[1]![k]! + p[2]![k]!) / 3) * (len / 2);
        }
      }
      steep += faceSteep;
      if (faceSteep > (worst?.area ?? 1)) worst = { at: middle.map((x) => x / faceSteep) as [number, number, number], area: faceSteep };
    }
  }
  out.push({ ok: Math.abs(floor) < 1e-3, name: 'on the bed', text: Math.abs(floor) < 1e-3 ? 'the lowest point is at z = 0' : `the lowest point is at z = ${n(floor)} mm, not 0` });
  out.push({ ok: bed > 1, name: 'flat base', text: `${n(bed, 0)} mm2 lies flat on the bed` });
  out.push({ ok: steep < 1, name: 'overhangs', text: steep < 1 ? `no face overhangs more than ${OVERHANG} degrees` : `${n(steep, 0)} mm2 overhangs more than ${OVERHANG} degrees and may need support${worst ? `; the largest is near (${worst.at.map((x) => n(x, 1)).join(', ')})` : ''}` });
  return out;
}

/** Joins the compiler's findings with the build's. `result` is null when the program was not built. */
export function reportOf(compiled: Compiled, result: RegenResult | null, meshes: ReadonlyMap<string, TessellatedBody> = new Map()): BuildReport {
  const doc = compiled.document;
  const diagnostics: Diag[] = [...compiled.diagnostics];
  const steps: BuildReport['steps'][number][] = [];
  for (const st of compiled.program.statements) {
    const id = st.name?.name;
    if (st.kind !== 'step' || id === undefined) continue;
    const f = doc.features.find((x) => x.id === id);
    const state = f && result?.features.get(id);
    if (state) steps.push({ id, kind: f.kind, state: state.state });
    else if (!f && st.value.t === 'call' && st.value.path[0]!.name !== 'variant') steps.push({ id, kind: st.value.path[0]!.name, state: 'notCompiled' });
  }
  if (result) {
    for (const [id, issue] of result.paramIssues) {
      const name = doc.parameters.find((p) => p.id === id)?.name ?? id;
      diagnostics.push({ severity: 'error', code: issue.code, message: `param '${name}': ${issue.message}`, span: compiled.params.get(name)?.span ?? { start: 0, end: 0 } });
    }
    for (const f of doc.features) {
      const state = result.features.get(f.id);
      const d = state && stepDiag(doc, compiled, result, f.id, state);
      if (d) diagnostics.push(d);
      // A sketch with loose points builds, and moves in ways nobody asked for when a size changes.
      const sk = result.sketches.get(f.id);
      if (sk && sk.dof > 0 && state?.state === 'ok') {
        const loose = Object.entries(sk.mobility).filter(([, m]) => m > 0).map(([e]) => e);
        diagnostics.push({ severity: 'warning', code: 'LOOSE_SKETCH', message: `sketch '${f.id}' is not fully held: ${sk.dof} way${sk.dof === 1 ? '' : 's'} to move${loose.length > 0 ? ` (${loose.slice(0, 8).join(', ')})` : ''}`, span: compiled.steps.get(f.id)?.span ?? { start: 0, end: 0 }, hint: 'Add sizes or constraints, or give places instead of guesses: p = point((10, 5)), not p = point(guess: (10, 5)).' });
      }
    }
  }
  diagnostics.sort((a, b) => a.span.start - b.span.start);
  const bodies = result ? [...result.bodies].map(([id, b]) => factsOf(doc, id, b)) : [];
  const built = result !== null && doc.features.every((f) => ['ok', 'suppressed', 'rolledBack'].includes(result.features.get(f.id)?.state ?? 'blocked'));
  return { ok: compiled.ok && built && !diagnostics.some((d) => d.severity === 'error'), diagnostics, steps, bodies, print: printChecks(bodies, meshes) };
}

/** One finding with its line of the program, as a compiler shows it. */
export function formatDiag(source: string, d: Diag): string {
  const { line, column } = positionOf(source, d.span.start);
  const text = source.split('\n')[line - 1] ?? '';
  const width = Math.max(1, Math.min(d.span.end - d.span.start, text.length - column + 1));
  const bar = String(line).length;
  return `${d.severity} ${d.code} at line ${line}, column ${column}: ${d.message}\n${line} | ${text}\n${' '.repeat(bar)} | ${' '.repeat(column - 1)}${'^'.repeat(width)}${d.hint ? `\n${' '.repeat(bar)}   ${d.hint}` : ''}`;
}

/** How full the box around a body is: a solid block where a thin bracket was meant shows at once. */
function fill(b: BodyFacts3D): string {
  const box = b.max.reduce((v, x, i) => v * (x - b.min[i]!), 1);
  return b.volume !== undefined && box > 0 ? ` (${n((100 * b.volume) / box, 0)}% of its box)` : '';
}

const MAX_SHOWN = 12;
const MAX_FACES = 16;

/** The whole report as text. */
export function formatReport(source: string, r: BuildReport): string {
  const out: string[] = [];
  const errors = r.diagnostics.filter((d) => d.severity === 'error');
  const warnings = r.diagnostics.filter((d) => d.severity === 'warning');
  const failed = r.steps.filter((s) => s.state !== 'ok' && s.state !== 'suppressed' && s.state !== 'rolledBack');
  out.push(r.ok ? `BUILT: every step built (${r.steps.length} steps).` : `NOT BUILT: ${errors.length} error${errors.length === 1 ? '' : 's'}.`);
  for (const d of [...errors, ...warnings].slice(0, MAX_SHOWN)) out.push('', formatDiag(source, d));
  if (errors.length + warnings.length > MAX_SHOWN) out.push('', `... and ${errors.length + warnings.length - MAX_SHOWN} more. Fix these first.`);
  const waiting = failed.filter((s) => s.state === 'blocked' || s.state === 'notCompiled').map((s) => s.id);
  if (waiting.length > 0) out.push('', `Not built because of the errors: ${waiting.join(', ')}.`);
  if (r.bodies.length > 0) out.push('', r.ok ? 'BODIES' : 'BODIES (so far, without the steps that failed)');
  for (const b of r.bodies) {
    const size = b.max.map((x, i) => n(x - b.min[i]!));
    out.push(`- ${b.id}${b.name !== b.id ? ` "${b.name}"` : ''}: ${size.join(' x ')} mm (x ${n(b.min[0])} to ${n(b.max[0])}, y ${n(b.min[1])} to ${n(b.max[1])}, z ${n(b.min[2])} to ${n(b.max[2])})${b.volume !== undefined ? `, volume ${n(b.volume / 1000)} cm3${fill(b)}` : ''}, ${b.solids ?? 1} solid${b.solids === 1 || b.solids === undefined ? '' : 's'}, ${b.faces} faces${b.visible ? '' : ', hidden'}`);
    if (b.flat.length > 0) out.push(`    flat faces: ${b.flat.slice(0, MAX_FACES).map((f) => `${f.name} looks ${f.looks} (${SIDE[f.looks]}) at ${f.looks[1]!.toLowerCase()} = ${n(f.at)}`).join('; ')}${b.flat.length > MAX_FACES ? ` and ${b.flat.length - MAX_FACES} more` : ''}`);
    for (const g of b.round.slice(0, MAX_SHOWN)) out.push(`    round, diameter ${n(g.diameter)} mm along ${g.along}: ${g.at.slice(0, 8).map((p) => `(${p.map((x) => n(x)).join(', ')})`).join(' ')}${g.at.length > 8 ? ` and ${g.at.length - 8} more` : ''}`);
  }
  if (r.print.length > 0) {
    out.push('', 'PRINTING');
    for (const c of r.print) out.push(`- ${c.ok ? 'ok' : 'CHECK'}: ${c.name}: ${c.text}`);
  }
  return out.join('\n');
}

