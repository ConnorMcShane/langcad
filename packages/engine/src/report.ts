// What a build made, for whoever wrote the program (ADR-019): a language model, a person in the code pane, or a test. Facts only,
// all from the compiler, the solver and the kernel: every error at its place in the text, then sizes, volumes, holes and printing
// checks. No model decides here whether a part is valid.

import { laidOn, laidOnLine, type LaidOn } from './laid-on';
import { withoutPlay } from './no-play';
import { floating } from './floating';
import { openEnds, type OpenEnd } from './slide-ends';
import { looseMotors } from './loose-motor';
import { noPivot } from './no-pivot';
import { offShaft } from './off-shaft';
import { pinWays } from './pin-way';
import { thinHoleWalls } from './hole-walls';
import { layParts } from './way-up';
import { textOff } from './text-off';
import { holdNothing } from './holds-nothing';
import { insertHoles } from './inserts';
import { beltsOf, describePart, frameOnFace, isoMetricHole, isTextPiece, toLocal, MOTORS, MATERIALS, PART_LIBRARY, positionOf, quoteName, resolveRef, type BodyState, type Compiled, type Diag, type FeatureState, type ModelDocument, type RegenResult, type TessellatedBody, type TrackedShape, plainReason, writesBody } from '@cad/document';

import { dirOf, meantOverlaps, nearestWay, partedBy, takeApart, type FitStep } from './exploded';
import { looksOf } from './looks';
import { partHints, partsList, valueIn, weigh, weightText, withWeights, type PartLine } from './parts';
import { onShafts, shaftLine, slipping, type OnShaft } from './shaft';
import { outsideLine, outsideMotors, type OutsideMotor } from './outside-motor';
import { belowWheels, belowWheelsLine, type BelowWheels } from './standing';
import { Solid } from './solid';
import { slidesOff } from './stays-on';
import { noWayIn } from './way-in';
import { checkMotion, shortCables, NOTHING_MOVES, type Drive, type Mechanism, type MotionReport } from './moving';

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
  readonly flat: readonly { readonly name: string; readonly looks: string; readonly at: number; readonly middle?: readonly [number, number, number] }[];
  /** The largest flat faces that lean, with where a sketch on them has its middle and how far they reach in its numbers. */
  readonly leaning?: readonly { readonly name: string; readonly looks: readonly number[]; readonly origin: readonly number[]; readonly xDir: readonly number[]; readonly x: readonly [number, number]; readonly y: readonly [number, number] }[];
  /** Round faces, grouped by axis and size: holes, bosses and rounded corners. */
  readonly round: readonly { readonly diameter: number; readonly along: string; readonly at: readonly (readonly [number, number, number])[]; /** For each place, how far the face reaches along its axis (mm), where its area tells. */ readonly long?: readonly number[] }[];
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
  /** Where each step that adds or removes material ended up. */
  readonly places: readonly { readonly id: string; readonly what: string; readonly text: string }[];
  /** How many of the program's own expectations the part meets. */
  readonly expected: { readonly met: number; readonly of: number };
  /** How the parts move and what they run into. Absent when the program has one body, or is not finished. */
  readonly motion?: MotionReport;
  /** The sliders that nothing stops, and which way they run off. */
  readonly openEnds?: readonly OpenEnd[];
  /** What the shown bodies weigh whose material is known (grams, printed parts as if solid), and how many are left out. Only when a part to make has a material. */
  readonly weight?: { readonly grams: number; readonly without: number };
  /** What to make and what to buy. Empty when nothing is bought and there is one body. */
  readonly parts: readonly PartLine[];
  /** The order to put the parts together, and the way each one comes out. Empty for one body. */
  readonly fit: readonly FitStep[];
  /** What sits on the shafts of the motors. */
  readonly shafts: readonly OnShaft[];
  /** What hangs lower than the wheels, when it has wheels and does not stand on them. */
  readonly below?: BelowWheels;
  /** Parts that are fixed to another one by the program and by nothing else. */
  readonly laid?: readonly LaidOn[];
  /** Parts that are flat shapes with sharp edges, when there are several. */
  readonly bare?: readonly string[];
  /** Moving arms that are plates with their motor on the outside. */
  readonly outside?: readonly OutsideMotor[];
}

/**
 * The parts that are a flat shape with sharp edges, as if cut from a sheet: nothing about them is turned, blended or rounded, and no
 * outline that adds to them has an arc. Only when there are three or more: one or two are a plain bracket, which is fine.
 */
function bareParts(doc: ModelDocument, result: RegenResult, parts: readonly PartLine[]): readonly string[] {
  const made = parts.filter((p) => p.get === 'make').flatMap((p) => p.bodies.slice(0, 1).map((b) => b.id));
  const steps = new Map(doc.features.map((f) => [f.id, f]));
  const soft = (id: string): boolean => {
    const f = steps.get(id);
    if (!f) return true;
    if (f.kind !== 'extrude') return !['hole', 'move', 'rotate', 'place', 'boolean', 'pattern', 'split', 'shell', 'thread'].includes(f.kind);
    if (f.operation === 'cut') return false;
    const sketch = steps.get(f.profiles[0]?.sketchId ?? '');
    return sketch?.kind !== 'sketch' || sketch.entities.some((e) => (e.kind === 'arc' || e.kind === 'spline') && !e.construction);
  };
  const bare = made.filter((id) => {
    const faces = result.bodies.get(id)?.tracked.items.filter((i) => i.kind === 'face') ?? [];
    return faces.length > 0 && ![...new Set(faces.map((x) => x.createdBy))].some(soft);
  });
  return bare.length >= 3 ? bare : [];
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

/** For a body that is a copy: the body whose shape it has. */
function copyOf(doc: ModelDocument, id: string): { readonly of: string; readonly id: string } | undefined {
  const first = (body: string): string => {
    const f = doc.features.find((x) => x.id === body);
    return f && 'copy' in f && f.copy ? first(f.target) : body;
  };
  const of = first(id);
  return of === id ? undefined : { of, id };
}

/** Saves a reader from working out which side of an outline became which face. */
function flatFaces(shape: TrackedShape, copy?: { readonly of: string; readonly id: string }): BodyFacts3D['flat'] {
  return shape.items.flatMap((i) => {
    const p = i.fingerprint;
    // The faces of a copy go by the name of the copy.
    // The sides of letters: nobody works on them, and there are hundreds.
    if (isTextPiece(i.key)) return [];
    const name = i.kind === 'face' && p.geom === 'plane' && p.axis ? faceName(copy && i.key.startsWith(`${copy.of}/`) ? `${copy.id}${i.key.slice(copy.of.length)}` : i.key) : null;
    const axis = name === null ? undefined : AXES.find(([, k]) => Math.abs(p.axis![k]) > 1 - 1e-6);
    return name !== null && axis ? [{ name, looks: `${p.axis![axis[1]] > 0 ? '+' : '-'}${axis[0]}`, at: p.centroid[axis[1]], middle: p.centroid }] : [];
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

/** For a sketch on a face that is not there: the flat faces its step did make. The top of a pocket is an opening, not a face. */
function facesLeft(f: ModelDocument['features'][number], result: Pick<RegenResult, 'bodies'>): string | undefined {
  if (f.kind !== 'sketch' || f.plane.kind !== 'face') return undefined;
  const shape = result.bodies.get(f.plane.target)?.tracked;
  const step = quoteName(f.plane.face.featureId);
  const own = shape ? flatFaces(shape).filter((x) => x.name.startsWith(`${step}.`)) : [];
  if (own.length === 0) return undefined;
  const asked = faceName(f.plane.face.key);
  return `'${step}' has no face ${asked ?? 'there'}: where a step cuts, that end is an opening. Its flat faces are ${own.slice(0, 8).map((x) => `${x.name} (looks ${SIDE[x.looks]}, at ${x.looks[1]!.toLowerCase()} = ${n(x.at)})`).join(', ')}.`;
}

/** For an edge that something interrupts, so that it is in pieces: how to take them all, or one of them. */
function piecesHint(shape: TrackedShape, key: string, candidates: readonly number[]): string | undefined {
  const said = spoken(key);
  if (!said.startsWith('edge(')) return undefined;
  const places = shape.items.filter((i) => i.kind === 'edge' && candidates.includes(i.index)).map((i) => `(${i.fingerprint.centroid.map((v) => n(v)).join(', ')})`);
  if (places.length < 2) return undefined;
  const more = (rest: string): string => `${said.slice(0, -1)}, ${rest})`;
  return `Something interrupts this edge, so it is in ${places.length} pieces. ${more('many: true')} takes them all, ${more(`near: ${places[0]}`)} takes one. Their middles: ${places.slice(0, 8).join(', ')}${places.length > 8 ? ', ...' : ''}.`;
}

/** A step that did not build, as a diagnostic at its statement. Null when it built, or only waits for another step. */
export function stepDiag(doc: ModelDocument, compiled: Pick<Compiled, 'steps'>, result: Pick<RegenResult, 'bodies'>, id: string, state: FeatureState): Diag | null {
  const span = compiled.steps.get(id)?.span ?? { start: 0, end: 0 };
  const f = doc.features.find((x) => x.id === id)!;
  switch (state.state) {
    case 'error': {
      const face = state.code === 'CUT_MISSES_BODY' || state.code === 'HOLE_MISSES_BODY' ? wrongFaceHint(doc, f, result) : state.code === 'FACE_LOST' ? facesLeft(f, result) : undefined;
      const cause = face ?? (state.likelyCause && state.likelyCause !== state.message ? state.likelyCause : undefined);
      const places = state.constraintIds && state.constraintIds.length > 0 ? ` Constraints: ${state.constraintIds.join(', ')}.` : '';
      return { severity: 'error', code: state.code, message: `step '${id}' did not build: ${state.message}${places}`, span, ...(cause ? { hint: cause } : {}) };
    }
    case 'referenceIssue': {
      const target = 'target' in f && typeof f.target === 'string' ? f.target : undefined;
      const shape = target !== undefined ? result.bodies.get(target)?.tracked : undefined;
      const names = shape ? faceNames(shape) : [];
      const what = state.issues.map((i) => (i.state === 'lost' ? `nothing matches ${spoken(String(i.ref))}` : `${spoken(String(i.ref))} matches ${i.candidates?.length ?? 'several'}, and one is needed`)).join('; ');
      const lost = state.issues.find((i) => i.state === 'lost');
      const several = lost ? undefined : state.issues.find((i) => i.state === 'ambiguous');
      const edge = shape && lost ? edgeHint(shape, String(lost.ref)) : shape && several ? piecesHint(shape, String(several.ref), several.candidates ?? []) : undefined;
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
  const groups = new Map<string, { diameter: number; along: string; at: Map<string, readonly [number, number, number]>; long: Map<string, number> }>();
  for (const i of shape.items) {
    const p = i.fingerprint;
    if (i.kind !== 'face' || p.geom !== 'cylinder' || p.radius === undefined || !p.axis || isTextPiece(i.key)) continue;
    const axis = AXES.find(([, k]) => Math.abs(p.axis![k]) > 1 - 1e-6);
    const along = axis?.[0] ?? `(${p.axis.map((x) => n(x)).join(', ')})`;
    const at = [...(p.location ?? p.centroid)] as [number, number, number];
    if (axis) at[axis[1]] = p.centroid[axis[1]];
    const key = `${n(p.radius, 3)}|${along}`;
    const g = groups.get(key) ?? { diameter: p.radius * 2, along, at: new Map(), long: new Map() };
    const place = at.map((x) => n(x)).join();
    g.at.set(place, at);
    // A round wall may be in two halves: together they have the area of the whole.
    g.long.set(place, (g.long.get(place) ?? 0) + (p.area ?? 0) / (2 * Math.PI * p.radius));
    groups.set(key, g);
  }
  return [...groups.values()].map((g) => ({ diameter: g.diameter, along: g.along, at: [...g.at.values()], long: [...g.long.values()] }));
}

/** A leaning face smaller than this share of the largest one is not worth a line. */
const LEANING = 0.2;

/** The large flat faces that are square to no axis. Without these numbers nobody can say where something lands on a sloped front. */
function leaningFaces(shape: TrackedShape, mesh: TessellatedBody | undefined): NonNullable<BodyFacts3D['leaning']> {
  if (!mesh) return [];
  const flat = shape.items.filter((i) => i.kind === 'face' && i.fingerprint.geom === 'plane' && i.fingerprint.axis && !isTextPiece(i.key));
  const largest = Math.max(0, ...flat.map((i) => i.fingerprint.area ?? 0));
  return flat.filter((i) => i.fingerprint.axis!.every((x) => Math.abs(x) < 1 - 1e-6) && (i.fingerprint.area ?? 0) >= LEANING * largest).slice(0, 4).flatMap((i) => {
    const [name, at] = [faceName(i.key), mesh.faces.find((f) => f.index === i.index)?.positions];
    if (name === null || !at) return [];
    const frame = frameOnFace(i.fingerprint.centroid, i.fingerprint.axis!);
    const [x, y]: [[number, number], [number, number]] = [[Infinity, -Infinity], [Infinity, -Infinity]];
    for (let k = 0; k + 2 < at.length; k += 3) {
      const p = toLocal(frame, [at[k]!, at[k + 1]!, at[k + 2]!]);
      [[x, p[0]], [y, p[1]]].forEach(([r, v]) => { (r as number[])[0] = Math.min((r as number[])[0]!, v as number); (r as number[])[1] = Math.max((r as number[])[1]!, v as number); });
    }
    return [{ name, looks: frame.normal, origin: frame.origin, xDir: frame.xDir, x, y }];
  });
}

function factsOf(doc: ModelDocument, id: string, b: BodyState, mesh?: TessellatedBody): BodyFacts3D {
  const leaning = leaningFaces(b.tracked, mesh);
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
    flat: flatFaces(b.tracked, copyOf(doc, b.bodyId)),
    ...(leaning.length > 0 ? { leaning } : {}),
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
  out.push({ ok: loose.length === 0, name: 'solid', text: loose.length === 0 ? 'every body is one closed solid' : loose.map((b) => `'${b.id}' is ${b.solids === 0 ? 'not a closed solid' : `${b.solids} separate pieces: parts of it do not touch`}`).join('; ') + (shown.length > 1 ? '. If those are parts of their own, such as two wheels, draw one of them and make each other one with place(..., copy: true) or move(..., copy: true)' : '') });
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

const DOES: Readonly<Record<string, string>> = { join: 'added', cut: 'cut away', intersect: 'kept in common' };
/** Two lengths closer than this are the same place for a reader. */
const SAME = 0.02;

/** What a cut that goes all the way through goes through, when there is air between: the flange, and also the pipe above it. */
function wallsOf(f: ModelDocument['features'][number], result: RegenResult, faces: readonly (readonly [number, number][])[]): string {
  const through = f.kind === 'hole' ? f.depth.kind === 'through' : f.kind === 'extrude' && f.operation === 'cut' && f.extent.kind === 'throughAll';
  if (!through) return '';
  const sketchId = f.kind === 'hole' ? f.sketchId : f.kind === 'extrude' ? f.profiles[0]?.sketchId : undefined;
  const normal = sketchId === undefined ? undefined : result.sketches.get(sketchId)?.frame.normal;
  const k = normal?.findIndex((x) => Math.abs(x) > 1 - 1e-6) ?? -1;
  if (k < 0) return '';
  const walls: [number, number][] = [];
  for (const [from, to] of faces.map((s) => s[k]!).sort((a, b) => a[0] - b[0])) {
    const last = walls.at(-1);
    if (last && from < last[1] + 1) last[1] = Math.max(last[1], to);
    else walls.push([from, to]);
  }
  if (walls.length < 2) return '';
  return `. GOES THROUGH ${walls.length} WALLS with air between them: ${walls.slice(0, 4).map(([a, b]) => `${'xyz'[k]} ${n(a, 1)} to ${n(b, 1)}`).join(', ')}. If only one was meant, give a ${f.kind === 'hole' ? 'depth' : 'distance'} instead of through`;
}

/**
 * Where a step's faces lie in the finished part, in words. A list of coordinates alone is read over: a wall that should stand at the
 * back edge and stands in the middle must say so.
 */
function placesOf(doc: ModelDocument, result: RegenResult, meshes: ReadonlyMap<string, TessellatedBody>): BuildReport['places'] {
  const out: { id: string; what: string; text: string }[] = [];
  for (const [bodyId, mesh] of meshes) {
    const body = result.bodies.get(bodyId);
    if (!body) continue;
    const owner = new Map(body.tracked.items.flatMap((i) => (i.kind === 'face' ? [[i.index, i.createdBy] as const] : [])));
    const boxes = new Map<string, { min: number[]; max: number[] }>();
    const spans = new Map<string, [number, number][][]>();
    for (const f of mesh.faces) {
      const by = owner.get(f.index);
      if (by === undefined) continue;
      const box = boxes.get(by) ?? { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
      const own = [0, 1, 2].map((): [number, number] => [Infinity, -Infinity]);
      for (let i = 0; i < f.positions.length; i++) {
        const k = i % 3;
        own[k] = [Math.min(own[k]![0], f.positions[i]!), Math.max(own[k]![1], f.positions[i]!)];
        box.min[k] = Math.min(box.min[k]!, f.positions[i]!);
        box.max[k] = Math.max(box.max[k]!, f.positions[i]!);
      }
      boxes.set(by, box);
      spans.set(by, [...(spans.get(by) ?? []), own]);
    }
    for (const f of doc.features) {
      const copied = /pattern|mirror/i.test(f.kind);
      // The copies and the shape they were made from are one group for a reader.
      const from = copied ? doc.features.filter((x) => x.id !== f.id && x.id !== bodyId && boxes.has(x.id) && JSON.stringify(f).includes(`"${x.id}"`)) : [];
      const own = boxes.get(f.id);
      const all = own ? [own, ...from.map((x) => boxes.get(x.id)!)] : [];
      const box = own && { min: [0, 1, 2].map((k) => Math.min(...all.map((b) => b.min[k]!))), max: [0, 1, 2].map((k) => Math.max(...all.map((b) => b.max[k]!))) };
      if (!box || f.id === bodyId || ['fillet', 'chamfer', 'shell', 'draft'].includes(f.kind)) continue;
      const what = 'operation' in f ? DOES[f.operation as string] : f.kind === 'hole' ? 'drilled' : copied ? (from.length > 0 ? `copies, together with ${from.map((x) => x.id).join(', ')}` : 'copies') : undefined;
      if (what === undefined) continue;
      const [min, max] = [body.bounds.min, body.bounds.max];
      const along = (k: 0 | 1, low: string, high: string, middle: string): string => {
        const [a, b] = [box.min[k]! - min[k]!, max[k]! - box.max[k]!];
        if (Math.abs(a - b) < SAME) return Math.abs(a) < SAME ? `the whole way from ${low} to ${high}` : middle;
        const edge = (d: number, side: string): string => (Math.abs(d) < SAME ? `at the ${side} edge` : `${n(d)} mm from the ${side} edge`);
        return `${edge(a, low)} and ${edge(b, high)}`;
      };
      const range = (['x', 'y', 'z'] as const).map((w, k) => `${w} ${n(box.min[k]!)} to ${n(box.max[k]!)}`).join(', ');
      out.push({ id: f.id, what, text: `${range}: ${along(0, 'left', 'right', 'centred left to right')}; ${along(1, 'front', 'back', 'centred front to back')}${wallsOf(f, result, spans.get(f.id) ?? [])}` });
    }
  }
  return out;
}

/** How far a body reaches along two directions, looking only at what lies between two depths along the third. */
function reachIn(mesh: TessellatedBody | undefined, origin: readonly number[], axes: readonly (readonly number[])[], [low, high]: readonly [number, number]): [number, number][] | undefined {
  const reach: [number, number][] = [[Infinity, -Infinity], [Infinity, -Infinity]];
  const take = (p: readonly number[]): void => reach.forEach((r, k) => { r[0] = Math.min(r[0], p[k]!); r[1] = Math.max(r[1], p[k]!); });
  for (const f of mesh?.faces ?? []) {
    for (let i = 0; i + 2 < f.indices.length; i += 3) {
      const t = [0, 1, 2].map((k) => axes.map((d) => [0, 1, 2].reduce((sum, c) => sum + (f.positions[f.indices[i + k]! * 3 + c]! - origin[c]!) * d[c]!, 0)));
      t.forEach((a, k) => {
        if (a[2]! >= low && a[2]! <= high) take(a);
        const b = t[(k + 1) % 3]!;
        for (const at of [low, high]) if ((a[2]! - at) * (b[2]! - at) < 0) take([0, 1].map((c) => a[c]! + ((at - a[2]!) / (b[2]! - a[2]!)) * (b[c]! - a[c]!)));
      });
    }
  }
  return reach[0]![0] <= reach[0]![1] ? reach : undefined;
}

/**
 * Shapes of a cut that lie wholly beside the body. The cut builds, because its other shapes do reach the body, and a hole is missing
 * without a word. Compared in the sketch's own numbers, which are the ones to correct.
 */
function besideBody(doc: ModelDocument, compiled: Compiled, result: RegenResult, meshes: ReadonlyMap<string, TessellatedBody>): Diag[] {
  const out: { readonly diag: (missing: readonly string[]) => Diag; readonly missing: readonly { readonly key: string; readonly at: string }[] }[] = [];
  /** One sketch may cut several parts, each with its own holes: a shape that reaches one of them is not lost. */
  const reached = new Set<string>();
  const value = valueIn(doc, result.paramValues);
  for (const f of doc.features) {
    if (f.kind !== 'extrude' || f.operation !== 'cut' || f.target === undefined || f.profiles.length < 2 || result.features.get(f.id)?.state !== 'ok') continue;
    // The finished body is compared with the sketch. One that was moved after the cut lies elsewhere, so nothing can be said.
    if (doc.features.slice(doc.features.indexOf(f) + 1).some((x) => (x.kind === 'move' || x.kind === 'rotate' || x.kind === 'scale' || x.kind === 'place') && x.target === f.target && !x.copy)) continue;
    const [body, solved] = [result.bodies.get(f.target), result.sketches.get(f.profiles[0]!.sketchId)];
    const sketch = doc.features.find((x) => x.id === f.profiles[0]!.sketchId);
    if (!body || !solved || sketch?.kind !== 'sketch') continue;
    const { normal: m, xDir: u, origin } = solved.frame;
    const v = [m[1] * u[2] - m[2] * u[1], m[2] * u[0] - m[0] * u[2], m[0] * u[1] - m[1] * u[0]];
    // A cut of some depth meets only what lies in that depth: under a sloped front, the rest of the part is no use to it.
    const deep = f.extent.kind === 'blind' && f.direction.kind === 'oneSide' ? value(f.extent.distance.expr) : undefined;
    const slab: readonly [number, number] = deep === undefined || f.direction.kind !== 'oneSide' ? [-Infinity, Infinity] : f.direction.flip ? [-deep - SAME, SAME] : [-SAME, deep + SAME];
    const reach = reachIn(meshes.get(f.target), origin, [u, v, m], slab);
    if (!reach) continue;
    const missing = f.profiles.flatMap((p) => {
      const key = `${p.sketchId} ${p.outer.join()}`;
      const at = p.outer.flatMap((id) => {
        const e = sketch.entities.find((x) => x.id === id);
        const r = solved.radii?.[id] ?? 0;
        const spots = e?.kind === 'circle' || e?.kind === 'arc' ? [solved.points[e.center]] : e?.kind === 'line' ? [solved.points[e.start], solved.points[e.end]] : [];
        return spots.flatMap((s) => (s ? [[s.x - r, s.y - r], [s.x + r, s.y + r]] : []));
      });
      if (at.length === 0) return [];
      const box = [0, 1].map((k) => [Math.min(...at.map((s) => s[k]!)), Math.max(...at.map((s) => s[k]!))]);
      // The body is the finished one. A shape that ends exactly where the body does has trimmed it there, so it did cut.
      return box.some(([low, high], k) => high! < reach[k]![0]! - SAME || low! > reach[k]![1]! + SAME) ? [{ key, at: `(${n((box[0]![0]! + box[0]![1]!) / 2)}, ${n((box[1]![0]! + box[1]![1]!) / 2)})` }] : (reached.add(key), []);
    });
    if (missing.length === 0) continue;
    const [x, y] = reach.map((r) => `${n(r[0]!)} to ${n(r[1]!)}`);
    const middle = reach.map((r) => n((r[0]! + r[1]!) / 2)).join(', ');
    out.push({ missing, diag: (missing) => ({
      severity: 'warning', code: 'CUT_BESIDE_BODY', span: compiled.steps.get(f.id)?.span ?? { start: 0, end: 0 },
      message: `${missing.length} of the ${f.profiles.length} shapes of this cut ${missing.length === 1 ? 'is' : 'are'} beside the body and cut${missing.length === 1 ? 's' : ''} nothing: ${missing.slice(0, 4).join(' ')} in the sketch '${sketch.id}'`,
      hint: `In that sketch the body reaches x ${x} and y ${y}, and its middle is (${middle}). Move the shapes onto it.`,
    }) });
  }
  return out.flatMap(({ diag, missing }) => {
    const lost = missing.filter((m) => !reached.has(m.key)).map((m) => m.at);
    return lost.length > 0 ? [diag(lost)] : [];
  });
}

/**
 * Material that a later join put back into a hole that goes through. Every step builds, the part is one solid, and the hole is partly
 * blocked. Found from the faces: a face of the later step that lies nearer to the hole's middle line than its wall does.
 */
function filledHoles(doc: ModelDocument, compiled: Compiled, result: RegenResult, meshes: ReadonlyMap<string, TessellatedBody>): Diag[] {
  const out: Diag[] = [];
  const joins = (id: string): boolean => doc.features.some((f) => f.id === id && 'operation' in f && f.operation === 'join');
  const order = new Map(doc.features.map((f, i) => [f.id, i]));
  for (const [bodyId, mesh] of meshes) {
    const items = result.bodies.get(bodyId)?.tracked.items.filter((i) => i.kind === 'face') ?? [];
    const faces = new Map(mesh.faces.map((f) => [f.index, f]));
    for (const f of doc.features) {
      const through = f.kind === 'hole' ? f.depth.kind === 'through' : f.kind === 'extrude' && f.operation === 'cut' && f.extent.kind === 'throughAll';
      if (!through) continue;
      const later = items.filter((i) => order.get(i.createdBy)! > order.get(f.id)! && joins(i.createdBy));
      if (later.length === 0) continue;
      const blocking = new Map<string, number>();
      for (const wall of items.filter((i) => i.createdBy === f.id && i.fingerprint.geom === 'cylinder')) {
        const { axis: d, location: line, radius: r } = wall.fingerprint;
        const own = faces.get(wall.index)?.positions;
        if (!d || !r || !own || !line) continue;
        const along = (p: ArrayLike<number>, i: number): number => (p[i]! - line[0]) * d[0]! + (p[i + 1]! - line[1]) * d[1]! + (p[i + 2]! - line[2]) * d[2]!;
        let [low, high] = [Infinity, -Infinity];
        for (let i = 0; i < own.length; i += 3) [low, high] = [Math.min(low, along(own, i)), Math.max(high, along(own, i))];
        for (const x of later) {
          const face = faces.get(x.index);
          // The middle of each triangle: the corners of a wide face can all lie outside the hole that it crosses.
          for (let i = 0; face && i < face.indices.length; i += 3) {
            const p = [0, 1, 2].map((k) => [0, 1, 2].reduce((sum, c) => sum + face.positions[face.indices[i + c]! * 3 + k]! / 3, 0));
            const t = along(p, 0);
            const away = Math.hypot(...p.map((v, k) => v - line[k]! - t * d[k]!));
            if (t > low + SAME && t < high - SAME && away < 0.95 * r) blocking.set(x.createdBy, r);
          }
        }
      }
      for (const [id, r] of blocking) {
        out.push({
          severity: 'warning', code: 'HOLE_FILLED', span: compiled.steps.get(id)?.span ?? { start: 0, end: 0 },
          message: `'${id}' puts material back into the hole '${f.id}' (diameter ${n(2 * r)} mm), which was cut before it`,
          hint: `If '${f.id}' must be open all the way, put '${id}' and its sketch above the step '${f.id}': joins first, then cuts. If the material belongs in the hole, leave it.`,
        });
      }
    }
  }
  return out;
}

/** The expectations of the program that the finished part does not meet, as warnings at their lines. */
function unmet(compiled: Compiled, bodies: readonly BodyFacts3D[]): Diag[] {
  const shown = bodies.filter((b) => b.visible);
  if (shown.length === 0) return [];
  const list = (p: readonly number[]): string => `(${p.map((x) => n(x)).join(', ')})`;
  return compiled.expected.flatMap((e): Diag[] => {
    const differs = (message: string): Diag[] => [{ severity: 'warning', code: 'EXPECT', message, span: e.span, hint: 'Change the step that makes it. Change this line only when it does not say what was asked for.' }];
    if (e.size) {
      const size = [0, 1, 2].map((k) => Math.max(...shown.map((b) => b.max[k]!)) - Math.min(...shown.map((b) => b.min[k]!)));
      return size.every((x, k) => Math.abs(x - e.size![k]!) < SAME) ? [] : differs(`the part should be ${list(e.size)} mm, and it is ${list(size)} mm`);
    }
    if (e.hole === undefined || !e.at) return [];
    const near = shown.flatMap((b) => b.round).flatMap((r) =>
      r.at.map((p) => {
        const skip = AXES.find(([a]) => a === r.along)?.[1];
        return { diameter: r.diameter, along: r.along, p, away: Math.hypot(...[0, 1, 2].map((k) => (k === skip ? 0 : p[k]! - e.at![k]!))) };
      }),
    );
    if (near.some((r) => Math.abs(r.diameter - e.hole!) < SAME && r.away < SAME)) return [];
    const same = near.filter((r) => Math.abs(r.diameter - e.hole!) < SAME).sort((a, b) => a.away - b.away)[0];
    const here = near.filter((r) => r.away < SAME)[0];
    return differs(`there should be a hole of ${n(e.hole)} mm at ${list(e.at)}, and ${here ? `the one there is ${n(here.diameter)} mm` : same ? `the nearest one of that size is along ${same.along} at ${list(same.p)}` : 'there is no hole of that size'}`);
  });
}

/** A fillet or chamfer of many edges that had to leave some out. */
function leftSharp(compiled: Compiled, f: ModelDocument['features'][number], { of, beside }: { readonly of: number; readonly beside: readonly (readonly string[])[] }): Diag {
  const count = new Map<string, number>();
  for (const steps of beside) {
    const where = steps.length > 1 ? `between ${steps.map((s) => `'${s}'`).join(' and ')}` : `on '${steps[0] ?? f.id}'`;
    count.set(where, (count.get(where) ?? 0) + 1);
  }
  return {
    severity: 'warning', code: 'EDGES_SHARP', span: compiled.steps.get(f.id)?.span ?? { start: 0, end: 0 },
    message: `'${f.id}' left ${beside.length} of ${of} edges sharp, without room for this size: ${[...count].map(([w, c]) => `${c} ${w}`).slice(0, 4).join(', ')}`,
    hint: `The other edges are ${f.kind === 'fillet' ? 'round' : 'bevelled'}. Fine when it is only for the look. Otherwise give these edges a step of their own with a smaller size.`,
  };
}

/** Refusals about the edges themselves: what stands near them has nothing to do with it. */
const NO_CORNER = ['EDGE_IS_SEAM', 'EDGE_IS_SMOOTH', 'EDGE_RUNS_ON'].map(plainReason);

/** What stands closest to the edges of a fillet or chamfer that could not be made: mostly a hole or a step in its way. */
function inTheWay(f: ModelDocument['features'][number], result: Pick<RegenResult, 'bodies'>, meshes: ReadonlyMap<string, TessellatedBody>): string | undefined {
  if (f.kind !== 'fillet' && f.kind !== 'chamfer') return undefined;
  const shape = result.bodies.get(f.target)?.tracked;
  const mesh = meshes.get(f.target);
  if (!shape || !mesh) return undefined;
  let best: { by: string; away: number } | undefined;
  for (const ref of f.edges) {
    const r = resolveRef(ref, shape);
    for (const index of r.state === 'resolved' ? r.targets : []) {
      const item = shape.items.find((i) => i.kind === 'edge' && i.index === index);
      const line = mesh.edges.find((e) => e.index === index)?.points;
      if (!item || !line) continue;
      const beside = new Set(item.key.replace(/#.*$/, '').split('&'));
      for (const face of mesh.faces) {
        const other = shape.items.find((i) => i.kind === 'face' && i.index === face.index);
        if (!other || beside.has(other.key)) continue;
        // Faces that end where the edge ends are its neighbours, not in its way.
        let away = Infinity;
        for (let i = 0; i < face.positions.length; i += 3) for (let k = 0; k + 5 < line.length; k += 3) away = Math.min(away, toLine(face.positions, i, line, k));
        if (away > 0.01 && (!best || away < best.away)) best = { by: other.createdBy, away };
      }
    }
  }
  return best && best.away < CLOSE ? `The nearest other thing is '${best.by}', ${n(best.away)} mm from this edge. ${f.kind === 'fillet' ? 'The radius' : 'The distance'} must be smaller than that. If the size was asked for, '${best.by}' or a face at this edge is in the wrong place: compare WHERE THINGS ARE with the request.` : undefined;
}

const CLOSE = 25;

/** The distance of a point to a piece of a line. */
function toLine(p: Float32Array, i: number, q: Float32Array, k: number): number {
  const a = [0, 1, 2].map((c) => q[k + c]!);
  const d = [0, 1, 2].map((c) => q[k + 3 + c]! - a[c]!);
  const v = [0, 1, 2].map((c) => p[i + c]! - a[c]!);
  const len = d.reduce((s, x) => s + x * x, 0);
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, d.reduce((s, x, c) => s + x * v[c]!, 0) / len));
  return Math.hypot(...v.map((x, c) => x - t * d[c]!));
}

/** A setting of a drive as a program writes it. */
const setting = (d: Pick<Drive, 'unit'>, value: number): string => (d.unit === 'angle' ? `${n((value * 180) / Math.PI, 0)} deg` : `${n(value, 1)} mm`);
const place = (p: readonly number[]): string => `(${p.map((x) => n(x, 1)).join(', ')})`;

function lostJoints(m: Mechanism): Diag[] {
  return m.lost.map((l): Diag => ({ severity: 'warning', code: 'JOINT_LOST', message: `the joint '${l.id}' does nothing: ${l.why}`, span: l.span, hint: 'Name the bodies as they are at the end of the program, and an axis that is still there.' }));
}

/** A pin in a bore, or two bores in line, may have this much play (mm). */
const PLAY = 1.5;

/**
 * Two parts on one round axis with no joint between them: a wheel on its axle, a lid on its pin. A model says that it turns, and
 * forgets to write it down. Two parts that share more than one axis, or a screw, are held together there, so nothing is said of those.
 */
function unsaid(compiled: Compiled, made: readonly BodyFacts3D[], bought: readonly BodyFacts3D[], meshes: ReadonlyMap<string, TessellatedBody>): Diag[] {
  const belts = beltsOf(compiled.document);
  const shown = made.filter((b) => b.visible && meshes.has(b.id));
  if (shown.length < 1) return [];
  const solids = new Map(shown.flatMap((b) => { const s = Solid.ofMesh(meshes.get(b.id)!); return s ? [[b.id, s] as const] : []; }));
  // The first gear of a train turns about its middle, also without a hinge.
  const joined = new Set(compiled.joints.flatMap((j) => (j.kind === 'gears' ? [j.body, j.by] : [j.body])));
  const held = new Set(compiled.joints.flatMap((j) => ('on' in j && j.on !== undefined ? [`${j.on} ${j.body}`] : [])));
  const motors = new Map(compiled.document.features.flatMap((f) => (f.kind === 'standardPart' && f.part === 'motor' ? [[f.id, MOTORS[f.size]?.shaft.across ?? 0] as const] : [])));
  const driving = bought.flatMap((m) => {
    const s = motors.has(m.id) && meshes.has(m.id) ? Solid.ofMesh(meshes.get(m.id)!) : null;
    if (s) solids.set(m.id, s);
    return s ? [{ ...m, round: m.round.filter((x) => Math.abs(x.diameter - motors.get(m.id)!) < 0.01) }] : [];
  });
  /** Held by a screw, so it is a mount and not a wheel. */
  const bolted = (b: BodyFacts3D): boolean => bought.some((x) => !motors.has(x.id) && x.round.some((p) => b.round.some((q) => p.along === q.along && p.at.some((u) => q.at.some((v) => [0, 1, 2].every((c) => AXES.find(([k]) => k === p.along)?.[1] === c || Math.abs(u[c]! - v[c]!) <= 0.05))))));
  return shown.flatMap((b, i): Diag[] => {
    if (joined.has(b.id) || belts.has(b.id)) return [];
    for (const a of [...shown.slice(0, i), ...(bolted(b) ? [] : driving)]) {
      if (belts.has(a.id)) continue;
      if (held.has(`${b.id} ${a.id}`)) continue;
      const lines = new Map<string, { readonly along: string; readonly at: readonly [number, number, number] }>();
      for (const [ra, rb] of a.round.flatMap((x) => b.round.map((y) => [x, y] as const))) {
        const k = AXES.find(([x]) => x === ra.along)?.[1];
        if (k === undefined || ra.along !== rb.along || Math.abs(ra.diameter - rb.diameter) > PLAY) continue;
        if (a.min[k]! > b.max[k]! + PLAY || b.min[k]! > a.max[k]! + PLAY) continue;
        for (const p of ra.at) for (const q of rb.at) {
          if ([0, 1, 2].some((c) => c !== k && Math.abs(p[c]! - q[c]!) > 0.05)) continue;
          const [inA, inB] = [solids.get(a.id)?.has(p), solids.get(b.id)?.has(q)];
          const fits = inA !== inB ? (inA ? rb.diameter > ra.diameter : ra.diameter > rb.diameter) : !inA && Math.abs(ra.diameter - rb.diameter) < 0.1;
          const screwed = bought.some((s) => !motors.has(s.id) && s.round.some((r) => r.along === ra.along && r.at.some((x) => [0, 1, 2].every((c) => c === k || Math.abs(x[c]! - q[c]!) <= 0.05))));
          if (fits && !screwed) lines.set(`${k} ${q.map((x, c) => (c === k ? '' : x.toFixed(1))).join(' ')}`, { along: rb.along, at: q });
        }
      }
      const span = compiled.steps.get(b.id)?.span ?? { start: 0, end: 0 };
      if (lines.size > 1 && (b.solids ?? 1) > 1) {
        return [{ severity: 'warning', code: 'TURNS_IN_PIECES', message: `'${b.id}' is ${b.solids} separate pieces on ${lines.size} axes of '${a.id}': as one part they cannot turn, each about its own`, span, hint: 'Draw one of them as a part, make each other one with move(..., copy: true) or place(..., copy: true), and give each its own hinge(...).' }];
      }
      if (lines.size !== 1) continue;
      const line = [...lines.values()][0]!;
      return [{ severity: 'warning', code: 'NO_JOINT', message: `'${b.id}' lies on one round axis with '${a.id}', and the program does not say whether it turns there`, span, hint: `If it turns, add${(compiled.steps.get(a.id)?.span.start ?? 0) > span.start ? ` below '${a.id}'` : ''}: ${b.id}_turn = hinge(${b.id}, on: ${a.id}, axis: ${line.along}, at: ${place(line.at)}), with from: and to: when it cannot go all the way round. If it is fixed there, add: ${b.id}_fix = attach(${b.id}, to: ${a.id}).` }];
    }
    return [];
  });
}

/** Parts that are in each other, as drawn or on their way. */
/** For a screw that stands in solid material: the hole it needs. */
function screwHint(compiled: Compiled, o: { readonly a: string; readonly b: string }): string | undefined {
  const both = compiled.document.features.flatMap((x) => (x.kind === 'standardPart' && (x.id === o.a || x.id === o.b) ? [x] : []));
  const motor = both.find((x) => x.part === 'motor');
  if (motor) {
    const m = MOTORS[motor.size];
    if (both.length === 2) return `Its screw holes are ${m?.holes.deep === undefined ? 'open' : `${m.holes.deep} mm deep`}. Put the screws at its holes, and make them no longer than what they pass through plus that depth. ${motor.size}: ${m?.room ?? ''}.`;
    return `Leave room for the motor. ${motor.size}, from its shaft: ${m?.room ?? ''}.`;
  }
  const part = both.find((x) => x.part === 'part');
  if (part) return `Leave room for it, and cut what it needs. ${describePart(part.size)}`;
  const f = compiled.document.features.find((x) => x.kind === 'standardPart' && x.part === 'screw' && (x.id === o.a || x.id === o.b));
  const h = f?.kind === 'standardPart' ? isoMetricHole(f.size) : undefined;
  return h ? `A screw makes no hole. For ${h.designation} cut one of ${h.clearance.normal} mm that it passes through, or ${h.tapDrill} mm that its thread bites into, along its whole length, and room for its head.` : undefined;
}

/** For two bought parts, such as a board and a screen: neither can be cut, so what helps is how far one has to go. */
function moveHint(compiled: Compiled, o: { readonly a: string; readonly b: string }, solids: ReadonlyMap<string, Solid>): string | undefined {
  const [a, b] = [solids.get(o.a), solids.get(o.b)];
  const stiff = compiled.document.features.filter((x) => x.kind === 'standardPart' && (x.id === o.a || x.id === o.b) && (x.part === 'part' || x.part === 'motor'));
  if (!a || !b || stiff.length < 2) return undefined;
  const [first, second] = partedBy(b, a);
  if (!first) return undefined;
  const part = stiff.find((x) => x.kind === 'standardPart' && x.part === 'part');
  const sizes = part?.kind === 'standardPart' ? describePart(part.size) : '';
  // A little more than what was measured, so that they do not touch.
  const far = (x: number): string => `${n(Math.ceil((x + 0.5) * 2) / 2)} mm`;
  const other = nearestWay(dirOf(first.way).map((x) => 0 - x) as unknown as readonly [number, number, number]);
  return `Both are bought, so neither can be cut: move one. The shortest way: '${o.b}' ${far(first.by)} towards ${first.way}, or '${o.a}' as far towards ${other}${second ? `. Next: '${o.b}' ${far(second.by)} towards ${second.way}` : ''}. Move its posts, holes and cables along.${sizes ? ` ${sizes}` : ''}`;
}

/** For two gears that run together with tooth on tooth: each was put in its place by hand, and nothing turned one to fit the other. */
function teethHint(compiled: Compiled, o: { readonly a: string; readonly b: string }): string | undefined {
  const j = compiled.joints.find((x) => x.kind === 'gears' && !x.rack && ((x.body === o.a && x.by === o.b) || (x.body === o.b && x.by === o.a)));
  if (j?.kind !== 'gears' || j.axis.kind !== 'gear' || j.byAxis.kind !== 'gear') return undefined;
  const gears = [j.axis.sketchId, j.byAxis.sketchId].flatMap((id) => {
    const st = compiled.steps.get(id);
    const g = st?.value.t === 'call' ? st.value.block?.find((x) => x.value.t === 'call' && x.value.path[0]?.name === 'gear') : undefined;
    return st && g?.name && g.value.t === 'call' ? [{ from: st.span.start, ref: `${id}.${g.name.name}`, name: g.name.name, fitted: g.value.args.some((x) => x.name?.name === 'meets') }] : [];
  }).sort((x, y) => x.from - y.from);
  const [first, second] = gears;
  if (j.ring) return 'A ring fits when it has the teeth of the sun and twice those of a planet, and the teeth of sun and ring together can be divided by the number of planets. Draw each planet with meets: and the sun, and the ring with inside: true, meets: and one planet, and toward: the angle from that planet back to the sun.';
  if (!first || !second || first.fitted || second.fitted) return undefined;
  return `The teeth lie on each other. Teeth that run together do not touch in the model. Draw ${second.name} with meets: ${first.ref} in place of its center: and module:, and with toward: the angle at which it lies from ${first.name}. That gives it its place, and turns its teeth into the gaps.`;
}

/** A direction in words: an axis, or its three numbers. */
function towards(d: readonly number[]): string {
  const long = Math.hypot(...d);
  const k = d.findIndex((x) => Math.abs(x) > long * (1 - 1e-6));
  return k >= 0 ? `${d[k]! < 0 ? '-' : ''}${'XYZ'[k]}` : `(${d.map((x) => Number((x / long).toFixed(2)) + 0).join(', ')})`;
}

/**
 * Knobs and caps ride on the shaft or the lever of the control that they sit on, and that is drawn standing still. So where the two meet
 * when the knob moves is no mistake.
 */
function withoutKnobs(m: MotionReport, bodies: readonly BodyFacts3D[], controls: ReadonlySet<string>): MotionReport {
  const box = (id: string): BodyFacts3D => bodies.find((b) => b.id === id)!;
  const sits = (a: string, b: string): boolean => controls.has(b) && [0, 1, 2].every((k) => box(a).min[k]! < box(b).max[k]! && box(b).min[k]! < box(a).max[k]!);
  return { ...m, travels: m.travels.map((t) => ({ ...t, hits: t.hits.filter((h) => !(h.a === t.drive.body && sits(h.a, h.b)) && !(h.b === t.drive.body && sits(h.b, h.a))) })) };
}

/** A cable that is bent more sharply than cables like. */
function sharpBends(compiled: Compiled, params: RegenResult['paramValues']): Diag[] {
  const value = valueIn(compiled.document, params);
  return compiled.document.features.flatMap((f): Diag[] => {
    const [across, bend] = f.kind === 'cable' && f.bend && !f.suppressed && f.route.length > 2 ? [value(f.diameter.expr), value(f.bend.expr)] : [];
    if (across === undefined || bend === undefined || bend >= 2 * across - 1e-6) return [];
    return [{ severity: 'warning', code: 'SHARP_BEND', message: `'${f.id}' is ${Number(across.toFixed(2))} mm thick and bends with a radius of ${Number(bend.toFixed(2))} mm`, span: compiled.steps.get(f.id)?.span ?? { start: 0, end: 0 }, hint: `Such a bend can break the wires in time. Give it ${Number((across * 3).toFixed(1))} mm, or at least ${Number((across * 2).toFixed(1))} mm: a longer way round, or via places further apart.` }];
  });
}

/** A cable between parts that move, and that is too short for how far they go. */
function tooShort(compiled: Compiled, m: Mechanism): Diag[] {
  return shortCables(m).map((c) => {
    const where = c.at.map(({ drive, value }) => `'${drive.id}' at ${drive.unit === 'angle' ? `${Math.round((value * 180) / Math.PI)} deg` : `${Number(value.toFixed(1))} mm`}`).join(' and ');
    return { severity: 'warning', code: 'CABLE_SHORT', message: `'${c.body}' is ${Math.round(c.long)} mm long, and with ${where} its ends are ${Math.round(c.apart)} mm apart`, span: compiled.steps.get(c.body)?.span ?? { start: 0, end: 0 }, hint: `It would be pulled out. Give it a longer way round, with via places, so that it is over ${Math.ceil(c.apart * 1.1)} mm long.` };
  });
}

/** A real cable gives way, so what it touches while a joint moves is not looked at. */
function withoutCables(m: MotionReport, cables: ReadonlySet<string>): MotionReport {
  return cables.size === 0 ? m : { ...m, travels: m.travels.map((t) => ({ ...t, hits: t.hits.filter((h) => !cables.has(h.a) && !cables.has(h.b)) })) };
}

function cableHint(compiled: Compiled, o: { readonly a: string; readonly b: string }): string | undefined {
  const f = compiled.document.features.find((x) => x.kind === 'cable' && (x.id === o.a || x.id === o.b));
  return f && `A cable ends at the face of a socket and goes round parts: move its via places, or cut room for it: channel(${o.a === f.id ? o.b : o.a}, cable: ${f.id}, open: Z), or without open: for a hole through a wall.`;
}

/** A gear that is taken along a rack and does not turn. Its teeth are drawn, so it is known what is missing: a hinge, and gears(...). */
function rackHint(compiled: Compiled, h: { readonly a: string; readonly b: string }): string | undefined {
  const sketch = new Map(compiled.document.features.flatMap((f) => (f.kind === 'sketch' ? [[f.id, f] as const] : [])));
  const made = (body: string, has: (sketchId: string) => boolean): boolean => compiled.document.features.some((f) => f.kind === 'extrude' && (writesBody(f) ?? f.id) === body && f.profiles.some((p) => has(p.sketchId)));
  const teeth = (id: string): boolean => (compiled.wheels.get(id)?.gears.size ?? 0) > 0;
  const bar = (id: string): boolean => sketch.get(id)?.entities.some((e) => e.id.endsWith('_pitch')) === true;
  const [gear, rack] = [[h.a, h.b], [h.b, h.a]].find(([x, y]) => made(x!, teeth) && !made(x!, bar) && made(y!, bar)) ?? [];
  if (gear === undefined || rack === undefined || compiled.joints.some((j) => j.kind === 'gears' && j.by === gear && j.body === rack)) return undefined;
  const turns = compiled.joints.some((j) => j.kind === 'hinge' && j.body === gear);
  return `The teeth of '${gear}' are in the rack of '${rack}', and nothing says that they run together. ${turns ? '' : `Let the gear turn on its motor or its axle, in place of attach: hinge(${gear}, on: motor, axis: Z, at: (x, y, z)). Then add`}${turns ? 'Add' : ''} this line: ${gear}_drive = gears(${gear}, ${rack}). On a carriage that slides on '${rack}' the gear then rolls along the rack.`;
}

function collisions(compiled: Compiled, m: MotionReport, solids: ReadonlyMap<string, Solid>): Diag[] {
  const span = (id: string): Diag['span'] => (compiled.steps.get(id) ?? compiled.names.find((s) => s.name?.name === id))?.span ?? { start: 0, end: 0 };
  return [
    ...m.overlaps.map((o): Diag => ({ severity: 'warning', code: 'PARTS_OVERLAP', message: `'${o.a}' and '${o.b}' are in each other, near ${place(o.at)}`, span: span(o.b), hint: cableHint(compiled, o) ?? moveHint(compiled, o, solids) ?? screwHint(compiled, o) ?? teethHint(compiled, o) ?? 'Two parts cannot fill one place. Cut room for one in the other, with 0.2 mm or more of play for printing, or move one of them.' })),
    ...m.apart.map((x): Diag => ({ severity: 'warning', code: 'ATTACHED_APART', message: `'${x.a}' is attached to '${x.b}', and the two do not touch anywhere`, span: span(x.id), hint: 'Nothing would hold it there. Let them meet: make one longer, add a pin or a hub between them, or make them one part with join:.' })),
    ...m.travels.flatMap((t) => t.hits.map((h): Diag => ({ severity: 'warning', code: 'PARTS_COLLIDE', message: `with '${t.drive.id}' at ${setting(t.drive, h.value)}, '${h.a}' runs into '${h.b}', near ${place(h.at)}`, span: span(t.drive.id), hint: rackHint(compiled, h) ?? 'If it goes the wrong way, change the signs: from: -110 deg, to: 0 deg in place of to: 110 deg. Otherwise give it more room there, move the axis, or make the range smaller.' }))),
  ];
}

/** Joins the compiler's findings with the build's. `result` is null when the program was not built. */
export function reportOf(compiled: Compiled, result: RegenResult | null, meshes: ReadonlyMap<string, TessellatedBody> = new Map(), mechanism: Mechanism = NOTHING_MOVES): BuildReport {
  const doc = compiled.document;
  const diagnostics: Diag[] = [...compiled.diagnostics];
  const steps: BuildReport['steps'][number][] = [];
  for (const st of compiled.program.statements) {
    const id = st.name?.name;
    if (st.kind !== 'step' || id === undefined) continue;
    const f = doc.features.find((x) => x.id === id);
    const state = f && result?.features.get(id);
    if (state) steps.push({ id, kind: f.kind, state: state.state });
    else if (!f && st.value.t === 'call' && st.value.path[0]!.name !== 'variant' && !compiled.names.includes(st)) steps.push({ id, kind: st.value.path[0]!.name, state: 'notCompiled' });
  }
  if (result) {
    for (const [id, issue] of result.paramIssues) {
      const name = doc.parameters.find((p) => p.id === id)?.name ?? id;
      diagnostics.push({ severity: 'error', code: issue.code, message: `param '${name}': ${issue.message}`, span: compiled.params.get(name)?.span ?? { start: 0, end: 0 } });
    }
    for (const f of doc.features) {
      const state = result.features.get(f.id);
      let d = state && stepDiag(doc, compiled, result, f.id, state);
      const blocker = d && state?.state === 'error' && !NO_CORNER.some((words) => state.message.includes(words)) ? inTheWay(f, result, meshes) : undefined;
      if (d && blocker !== undefined) d = { ...d, hint: blocker };
      if (d) diagnostics.push(d);
      if (state?.state === 'ok' && state.leftSharp) diagnostics.push(leftSharp(compiled, f, state.leftSharp));
      // A sketch with loose points builds, and moves in ways nobody asked for when a size changes.
      const sk = result.sketches.get(f.id);
      if (sk && sk.dof > 0 && state?.state === 'ok') {
        const loose = Object.entries(sk.mobility).filter(([, m]) => m > 0).map(([e]) => e);
        diagnostics.push({ severity: 'warning', code: 'LOOSE_SKETCH', message: `sketch '${f.id}' is not fully held: ${sk.dof} way${sk.dof === 1 ? '' : 's'} to move${loose.length > 0 ? ` (${loose.slice(0, 8).join(', ')})` : ''}`, span: compiled.steps.get(f.id)?.span ?? { start: 0, end: 0 }, hint: 'Add sizes or constraints, or give places instead of guesses: p = point((10, 5)), not p = point(guess: (10, 5)).' });
      }
    }
  }
  if (result) diagnostics.push(...besideBody(doc, compiled, result, meshes), ...filledHoles(doc, compiled, result, meshes));
  diagnostics.sort((a, b) => a.span.start - b.span.start);
  const bodies = result ? [...result.bodies].map(([id, b]) => factsOf(doc, id, b, meshes.get(id))) : [];
  const built = result !== null && doc.features.every((f) => ['ok', 'suppressed', 'rolledBack'].includes(result.features.get(f.id)?.state ?? 'blocked'));
  // Only a finished part is compared: while a step is missing, every size may still change.
  const ok = compiled.ok && built && !diagnostics.some((d) => d.severity === 'error');
  const missed = ok ? unmet(compiled, bodies) : [];
  const bought = new Map(doc.features.flatMap((f) => (f.kind === 'standardPart' ? [[f.id, f] as const] : [])));
  const cables = new Set(doc.features.flatMap((f) => (f.kind === 'cable' ? [f.id] : [])));
  const looks = looksOf(compiled);
  const made = bodies.filter((b) => !bought.has(b.id) && !cables.has(b.id) && looks.get(b.id)?.bought === undefined);
  const hints = partHints(doc, mechanism, result?.paramValues, result?.sketches);
  const all = new Map(ok ? bodies.flatMap((b) => {
    const s = b.visible && meshes.has(b.id) ? Solid.ofMesh(meshes.get(b.id)!) : null;
    return s ? [[b.id, s] as const] : [];
  }) : []);
  // One body alone has nothing to meet.
  const solids: ReadonlyMap<string, Solid> = bodies.length > 1 ? all : new Map();
  const meant = meantOverlaps(solids, hints);
  const controls = new Set([...bought].flatMap(([id, f]) => (f.part === 'part' && PART_LIBRARY[f.size]?.group === 'Controls' ? [id] : [])));
  const motion = ok && bodies.length > 1 ? withoutCables(withoutKnobs(checkMotion(mechanism, meshes, meant.bite), bodies, controls), cables) : undefined;
  const fit = ok && bodies.length > 1 ? takeApart(solids, hints) : [];
  if (ok && result) missed.push(...textOff(doc, compiled, result, all));
  if (ok && result) missed.push(...sharpBends(compiled, result.paramValues), ...tooShort(compiled, mechanism));
  if (ok) missed.push(...lostJoints(mechanism), ...insertHoles(compiled, made, meshes, hints), ...(made.length > 0 && bodies.every((b) => b.visible) ? holdNothing(compiled, solids, hints) : []));
  const met = compiled.expected.length - missed.filter((d) => d.code !== 'JOINT_LOST').length;
  const shafts = ok ? onShafts(compiled, bodies) : [];
  const below = ok ? belowWheels(compiled, bodies) : undefined;
  const laid = ok && bodies.every((b) => b.visible) ? laidOn(compiled, mechanism, solids, hints) : [];
  missed.push(...slipping(compiled, shafts), ...(result ? noWayIn(compiled, result, fit, meshes, motion?.overlaps ?? []) : []));
  for (const c of ok ? (mechanism.contacts ?? []) : []) if (c.jams) missed.push({
    severity: 'warning', code: 'CAM_JAMS', span: compiled.joints.find((j) => j.kind === 'rests' && j.body === c.body)?.span ?? { start: 0, end: 0 },
    message: `with '${c.lead}' at ${setting(mechanism.drives.find((d) => d.id === c.lead)!, c.jams.at)}, '${c.on}' would have to lift '${c.body}' by ${n(c.jams.by, 1)} mm at once: it jams there`,
    hint: 'Make that side of the cam a slope: hull of two circles, or a disc beside its axis. A steep side is only for falling, so mirror the outline when it has one.',
  });
  if (ok) missed.push(...withoutPlay(compiled, made, solids), ...pinWays(compiled, mechanism, bodies, solids), ...offShaft(compiled, mechanism, bodies, solids), ...noPivot(compiled, mechanism, bodies, solids), ...looseMotors(compiled, mechanism, solids, hints), ...(made.length > 0 && bodies.every((b) => b.visible) ? floating(compiled, solids, hints) : []), ...thinHoleWalls(compiled, made, all));
  if (motion) missed.push(...slidesOff(compiled, mechanism, bodies, solids, hints), ...unsaid(compiled, made, bodies.filter((b) => bought.has(b.id)), meshes), ...collisions(compiled, { ...motion, overlaps: motion.overlaps.filter((o) => !meant.melted(o.a, o.b)) }, solids));
  const open = motion && bodies.every((b) => b.visible) ? openEnds(mechanism, solids, hints) : [];
  const visible = bodies.filter((b) => b.visible);
  const weights = weigh(doc, looks, visible);
  const weight = ok && made.some((b) => weights.has(b.id)) ? { grams: [...weights.values()].reduce((k, w) => k + w.grams, 0), without: visible.length - weights.size } : undefined;
  const parts = result ? withWeights(partsList(doc, bodies, result.paramValues, looks), weight ? weights : new Map()) : [];
  const bare = result ? bareParts(doc, result, parts) : [];
  const outside = ok ? outsideMotors(compiled, bodies) : [];
  return { ok, diagnostics: [...diagnostics, ...missed], steps, bodies, ...(below ? { below } : {}), ...(laid.length > 0 ? { laid } : {}), ...(bare.length > 0 ? { bare } : {}), ...(outside.length > 0 ? { outside } : {}), print: [...printChecks(made, meshes).filter((c) => c.name === 'solid' || (compiled.joints.length === 0 && bought.size === 0)), ...(ok ? layParts(made, meshes) : [])], ...(weight ? { weight } : {}), parts, fit, shafts, places: result ? placesOf(doc, result, meshes) : [], expected: { met: ok ? met : 0, of: compiled.expected.length }, ...(motion ? { motion } : {}), ...(open.length > 0 ? { openEnds: open } : {}) };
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

/** Remarks of one kind that are shown before those of another kind have had their turn. */
const OF_A_KIND = 4;

/** What may be the cause of other remarks first, what may only follow from them last, and no kind that hides all others. */
function inOrder(warnings: readonly Diag[]): Diag[] {
  const rank = (d: Diag): number => (d.code === 'PARTS_OVERLAP' ? 0 : d.code === 'NO_WAY_IN' ? 2 : 1);
  const seen = new Map<string, number>();
  const placed = [...warnings].sort((a, b) => rank(a) - rank(b)).map((d) => {
    const k = seen.get(d.code) ?? 0;
    seen.set(d.code, k + 1);
    return { d, late: k >= OF_A_KIND ? 1 : 0 };
  });
  return placed.sort((a, b) => a.late - b.late).map((p) => p.d);
}

/** The whole report as text. */
export function formatReport(source: string, r: BuildReport): string {
  const out: string[] = [];
  const errors = r.diagnostics.filter((d) => d.severity === 'error');
  const warnings = r.diagnostics.filter((d) => d.severity === 'warning');
  const failed = r.steps.filter((s) => s.state !== 'ok' && s.state !== 'suppressed' && s.state !== 'rolledBack');
  out.push(r.ok ? `BUILT: every step built (${r.steps.length} steps).` : `NOT BUILT: ${errors.length} error${errors.length === 1 ? '' : 's'}.`);
  const shown = [...errors, ...inOrder(warnings)];
  for (const d of shown.slice(0, MAX_SHOWN)) out.push('', formatDiag(source, d));
  if (shown.length > MAX_SHOWN) {
    const rest = new Map<string, number>();
    for (const d of shown.slice(MAX_SHOWN)) rest.set(d.code, (rest.get(d.code) ?? 0) + 1);
    out.push('', `... and ${shown.length - MAX_SHOWN} more (${[...rest].map(([code, k]) => `${k} x ${code}`).join(', ')}). Fix these first.`);
  }
  const waiting = failed.filter((s) => s.state === 'blocked' || s.state === 'notCompiled').map((s) => s.id);
  if (waiting.length > 0) out.push('', `Not built because of the errors: ${waiting.join(', ')}.`);
  // Near the top: in a long report nobody reads on when there are no warnings.
  if (r.ok && (r.bare || r.outside)) out.push('', 'LOOK');
  if (r.ok && r.outside) out.push(...r.outside.map(outsideLine));
  if (r.ok && r.bare) out.push(`- CHECK: ${r.bare.join(', ')}: flat with sharp edges, as if cut from a sheet. Unless the request gives their exact shape, make them look printed: an arm is a thick hull with a waist, a round housing a revolve, a plate has corner_radius, and fillet softens the outer edges.`);
  if (r.bodies.length > 0) out.push('', r.ok ? 'BODIES' : 'BODIES (so far, without the steps that failed)');
  // Nobody works on the faces of a screw: they would only hide those of the parts that are made.
  const buy = new Set(r.parts.flatMap((p) => (p.get === 'buy' ? p.bodies.map((x) => x.id) : [])));
  for (const b of r.bodies) {
    const size = b.max.map((x, i) => n(x - b.min[i]!));
    out.push(`- ${b.id}${b.name !== b.id ? ` "${b.name}"` : ''}: ${size.join(' x ')} mm (x ${n(b.min[0])} to ${n(b.max[0])}, y ${n(b.min[1])} to ${n(b.max[1])}, z ${n(b.min[2])} to ${n(b.max[2])})${b.volume !== undefined ? `, volume ${n(b.volume / 1000)} cm3${fill(b)}` : ''}, ${b.solids ?? 1} solid${b.solids === 1 || b.solids === undefined ? '' : 's'}, ${b.faces} faces${b.visible ? '' : ', hidden'}`);
    if (b.flat.length > 0 && !buy.has(b.id)) out.push(`    flat faces: ${b.flat.slice(0, MAX_FACES).map((f) => `${f.name} looks ${f.looks} (${SIDE[f.looks]}) at ${f.looks[1]!.toLowerCase()} = ${n(f.at)}`).join('; ')}${b.flat.length > MAX_FACES ? ` and ${b.flat.length - MAX_FACES} more` : ''}`);
    for (const f of buy.has(b.id) ? [] : (b.leaning ?? [])) out.push(`    leaning face: ${f.name} looks (${f.looks.map((x) => n(x)).join(', ')}). A sketch on it has its (0, 0) at (${f.origin.map((x) => n(x)).join(', ')}) and its x along (${f.xDir.map((x) => n(x)).join(', ')}); there the face reaches x ${n(f.x[0])} to ${n(f.x[1])} and y ${n(f.y[0])} to ${n(f.y[1])}`);
    for (const g of b.round.slice(0, MAX_SHOWN)) out.push(`    round, diameter ${n(g.diameter)} mm along ${g.along}: ${g.at.slice(0, 8).map((p) => `(${p.map((x) => n(x)).join(', ')})`).join(' ')}${g.at.length > 8 ? ` and ${g.at.length - 8} more` : ''}`);
  }
  if (r.places.length > 0) {
    out.push('', 'WHERE THINGS ARE (seen from the front)');
    for (const p of r.places.slice(0, MAX_FACES)) out.push(`- ${p.id}, ${p.what}: ${p.text}`);
    if (r.places.length > MAX_FACES) out.push(`- and ${r.places.length - MAX_FACES} more`);
  }
  if (r.ok && r.expected.of > 0) out.push('', `EXPECTED: ${r.expected.met} of ${r.expected.of} are as the program expects.`);
  if (r.parts.length > 0) out.push('', 'PARTS LIST', ...r.parts.map((p) => `- ${p.get}: ${p.count} x ${p.name}${p.grams === undefined ? '' : ` (${p.material ? `${MATERIALS[p.material]!.label}, ` : ''}${weightText(p.grams)})`}`));
  const wires = r.parts.flatMap((p) => (p.wire?.pins ? [`- ${p.id}: ${p.wire.pins[0]} to ${p.wire.pins[1]}`] : []));
  if (wires.length > 0) out.push('', 'WIRING', ...wires);
  if (r.weight) out.push('', `WEIGHT: ${weightText(r.weight.grams)}, with printed parts as if solid${r.weight.without > 0 ? `. ${r.weight.without} of the bodies ${r.weight.without === 1 ? 'is' : 'are'} not counted: no material is given, or it is a library part` : ''}.`);
  if (r.fit.length > 1) {
    out.push('', 'PUTTING IT TOGETHER (in this order)');
    r.fit.forEach((s, i) => out.push(`${i + 1}. ${s.body}${s.carries ? ` with ${s.carries.join(', ')} on it` : ''}${i === 0 ? '' : s.bends ? `: laid in from place to place${s.before ? `, just before ${s.before} goes in` : ''}` : s.stuck ? `: CHECK: it cannot slide into its place, see NO_WAY_IN` : `: goes in towards ${s.dir ? towards(s.dir.map((x) => -x)) : s.out!.startsWith('-') ? s.out!.slice(1) : `-${s.out}`}${s.last ? `, then ${n(Math.hypot(...s.last), 1)} mm towards ${towards(s.last)} into its place` : ''}, at ${s.on}${s.group ? `, while ${s.group} is still apart from the rest` : ''}`}`));
  }
  if (r.laid) out.push(...(r.fit.length > 1 ? [] : ['', 'PUTTING IT TOGETHER']), laidOnLine(r.laid));
  if (r.shafts.length > 0) out.push('', 'ON THE MOTOR', ...r.shafts.map(shaftLine));
  if (r.below) out.push('', 'STANDING', belowWheelsLine(r.below));
  if (r.motion && r.motion.travels.length > 0) {
    out.push('', 'MOVING PARTS');
    for (const t of r.motion.travels) {
      const free = t.hits.length === 0 ? 'no part runs into another on the way' : `runs into something at ${setting(t.drive, t.hits[0]!.value)}`;
      const ends = t.ends.map((e) => `; at ${setting(t.drive, e.value)} ${t.body === t.drive.body ? 'it' : t.body} lies at x ${n(e.min[0], 1)} to ${n(e.max[0], 1)}, y ${n(e.min[1], 1)} to ${n(e.max[1], 1)}, z ${n(e.min[2], 1)} to ${n(e.max[2], 1)}`).join('');
      out.push(`- ${t.drive.id}: ${t.drive.body} ${t.drive.unit === 'angle' ? 'turns' : 'slides'} from ${setting(t.drive, t.drive.from)} to ${setting(t.drive, t.drive.to)}: ${free}${ends}${t.turns.map((w) => `; ${w.body} turns ${n(Math.abs(w.ratio), 3)} times as far${w.across ? '' : `, the ${w.ratio < 0 ? 'other' : 'same'} way round`}`).join('')}${(t.follows ?? []).map((w) => `; ${w.body} goes along${w.unit === 'angle' && w.to - w.from > 6 ? '' : ` and ${w.unit === 'angle' ? 'swings' : 'slides'} between ${setting(w, w.from)} and ${setting(w, w.to)}`}`).join('')}${(t.rolls ?? []).map((w) => `; ${w.body} rolls along the rack of ${w.on}, ${n(Math.abs(w.turns), 1)} turns from one end to the other`).join('')}${r.openEnds?.some((o) => o.drive === t.drive.id) ? `; no part stops it towards ${r.openEnds.find((o) => o.drive === t.drive.id)!.ways.join(' or ')}: pushed further than this, it comes off` : ''}`);
      for (const f of t.follows ?? []) if (f.hangs) {
        const say = (x: number): string => setting(f, x);
        out.push(`- CHECK: ${f.body} hangs above ${f.hangs.on} for ${n(100 * f.hangs.share, 0)}% of the way, because its own joint ends at ${say(f.from)}. 0 is where it is drawn. To follow ${f.hangs.on} all the way, give that joint from: ${say(f.hangs.from)}, to: ${say(f.hangs.to)}. Leave it when it should stop there`);
      }
    }
  }
  if (r.motion && r.motion.travels.length === 0 && r.parts.filter((p) => p.get === 'make').reduce((k, p) => k + p.count, 0) > 1) {
    out.push('', 'MOVING PARTS', '- none: the program has no hinge, slider or gears. If a part should turn or slide, say so with a joint; then the build checks it, and the person can move it in the view');
  }
  if (r.print.length > 0) {
    out.push('', 'PRINTING');
    for (const c of r.print) out.push(`- ${c.ok ? 'ok' : 'CHECK'}: ${c.name}: ${c.text}`);
  }
  return out.join('\n');
}

