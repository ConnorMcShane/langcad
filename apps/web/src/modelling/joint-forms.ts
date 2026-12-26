// The Joint dialog in plain data: what was clicked, and the line of the program it makes (ADR-022). The first click says which part
// moves, a click on another part says what holds it, and a round face or an edge gives the axis.

import { ANGLE, LENGTH, parseProgram, printAxis, type AxisRef, type Env, type Id, type JointKind, type JointLine, type ModelDocument, type TopoRef } from '@cad/document';
import { checkScalar, type FieldErrors, type Pick } from './feature-forms';

export const JOINT_KINDS: readonly { readonly id: JointKind; readonly label: string; readonly moves: string; readonly other: string; readonly says: string; readonly word: string }[] = [
  { id: 'hinge', label: 'Hinge', moves: 'Part that turns', other: 'Held by', says: 'Turns about an axis, such as a wheel or a lid.', word: 'hinge' },
  { id: 'slider', label: 'Slider', moves: 'Part that slides', other: 'Held by', says: 'Slides along a line, such as a drawer.', word: 'slide' },
  { id: 'attach', label: 'Fixed', moves: 'Part', other: 'Fixed to', says: 'Moves along with another part, such as a knob on a shaft.', word: 'fit' },
  { id: 'rests', label: 'Rests on a cam', moves: 'Part that is pushed', other: 'Pushed by', says: 'Lies on another part and goes up and down with its outline. It needs a slider or a hinge of its own first.', word: 'rest' },
  { id: 'gears', label: 'Gears or belt', moves: 'Gear that is turned', other: 'Gear it drives', says: 'Two gears, two pulleys, a worm and its wheel, or a gear and a rack. The ratio follows from their teeth.', word: 'drive' },
];
export const kindOf = (id: JointKind) => JOINT_KINDS.find((k) => k.id === id)!;

export type WorldWay = 'X' | '-X' | 'Y' | '-Y' | 'Z' | '-Z';

export interface JointDraft {
  readonly kind: JointKind;
  /** Empty: a name is made from the part that moves. */
  readonly name: string;
  readonly body: Id | '';
  readonly other: Id | '';
  /** Empty: from the click. Otherwise a direction of the world. */
  readonly way: WorldWay | '';
  /** A place on the axis, for a direction of the world. */
  readonly at: readonly [string, string, string];
  readonly round: boolean;
  readonly from: string;
  readonly to: string;
  /** The axis of a joint that is changed, as it is written, until another one is chosen. */
  readonly kept?: string;
}

export const NEW_JOINT: JointDraft = { kind: 'hinge', name: '', body: '', other: '', way: '', at: ['0 mm', '0 mm', '0 mm'], round: true, from: '0 deg', to: '90 deg' };

/** The usual range of a kind that is chosen. */
export const rangeFor = (kind: JointKind): Partial<JointDraft> => (kind === 'slider' ? { from: '0 mm', to: '20 mm' } : { from: '0 deg', to: '90 deg' });

export function draftFromJoint(j: JointLine): JointDraft {
  const world = /^-?\s*[XYZ]$/.test(j.axis ?? '') ? (j.axis!.replace(/\s/g, '') as WorldWay) : '';
  const call = j.at === undefined ? undefined : parseProgram(`p = f(at: ${j.at})`).statements[0]?.value;
  const spot = call?.t === 'call' ? call.args[0]?.value : undefined;
  const text = `p = f(at: ${j.at})`;
  const at = spot?.t === 'tuple' && spot.items.length === 3 ? (spot.items.map((v) => text.slice(v.span.start, v.span.end)) as unknown as JointDraft['at']) : NEW_JOINT.at;
  const usual = rangeFor(j.kind);
  return {
    kind: j.kind, name: j.id, body: j.body, other: j.other ?? '', way: world, at, round: j.kind !== 'hinge' || (j.from === undefined && j.to === undefined),
    from: j.from ?? usual.from!, to: j.to ?? (j.kind === 'hinge' && j.from !== undefined ? '360 deg' : usual.to!),
    ...(world === '' && j.axis !== undefined ? { kept: j.axis } : {}),
  };
}

export type JointPick = Pick & { readonly kind: string };

export interface Clicked<P extends JointPick = JointPick> {
  readonly body: Id | '';
  readonly other: Id | '';
  readonly axis?: AxisRef | WorldWay;
  /** The picks that still count. */
  readonly used: readonly P[];
}

/** What the clicks say. A later click on a part takes the place of an earlier one; an edge is always the axis. */
export function readClicks<P extends JointPick>(d: JointDraft, picks: readonly P[], refOf: (p: Pick, kind: 'face' | 'edge') => TopoRef | undefined): Clicked<P> {
  const faces = picks.filter((p) => p.kind === 'face');
  const body = d.body || (faces[0]?.bodyId ?? '');
  const own = faces.findLast((p) => p.bodyId === body);
  const held = faces.findLast((p) => p.bodyId !== body);
  const edge = picks.findLast((p) => p.kind === 'edge');
  const axisOf = (p: P | undefined): AxisRef | WorldWay | undefined => {
    const ref = p && refOf(p, 'face');
    if (ref?.fingerprint.geom === 'cylinder') return { kind: 'cylinder', face: ref };
    if (d.kind !== 'slider' || ref?.fingerprint.geom !== 'plane') return undefined;
    // It slides the way the clicked face looks.
    const k = ref.fingerprint.axis?.findIndex((x) => Math.abs(x) > 0.99999) ?? -1;
    return k < 0 ? undefined : (`${ref.fingerprint.axis![k]! < 0 ? '-' : ''}${'XYZ'[k]!}` as WorldWay);
  };
  const line = edge && refOf(edge, 'edge');
  const axis = line ? ({ kind: 'edge', edge: line } as const) : (axisOf(own) ?? axisOf(held));
  const used = picks.filter((p) => p === own || p === held || p === edge);
  return { body, other: held?.bodyId ?? d.other, ...(axis ? { axis } : {}), used };
}

/** A free name from the part that moves: lid_hinge. */
export function jointName(doc: ModelDocument, d: { readonly kind: JointKind; readonly body: Id | '' }, taken: ReadonlySet<string>): string {
  const part = doc.features.find((f) => f.id === d.body)?.name ?? d.body;
  const word = `${part.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(?=\d)/, 'part_') || 'part'}_${kindOf(d.kind).word}`;
  for (let n = 1; ; n++) {
    const name = n === 1 ? word : `${word}_${n}`;
    if (!taken.has(name)) return name;
  }
}

export type JointResult = { readonly ok: true; readonly line: JointLine } | { readonly ok: false; readonly errors: FieldErrors };

export function buildJoint(d: JointDraft, clicked: Clicked, doc: ModelDocument, env: Env, taken: ReadonlySet<string>): JointResult {
  const errors: FieldErrors = {};
  const { body, other } = clicked;
  const k = kindOf(d.kind);
  if (body === '') errors.target = 'Click the part that moves, or choose it here.';
  if (other === '' && (d.kind === 'attach' || d.kind === 'gears' || d.kind === 'rests')) errors.faces = `Click the other part, or choose it here.`;
  else if (body !== '' && other === body) errors.faces = `${k.moves} and ${k.other.toLowerCase()} are the same part.`;
  const name = d.name.trim() || jointName(doc, { kind: d.kind, body }, taken);
  if (name.includes('`') || name.includes('\n')) errors.name = 'Use letters, digits and _.';
  else if (taken.has(name)) errors.name = `'${name}' is already the name of something else.`;
  const moves = d.kind === 'hinge' || d.kind === 'slider';
  let axis: string | undefined;
  let at: string | undefined;
  let range: Partial<JointLine> = {};
  if (moves) {
    if (d.way !== '') axis = d.way;
    else if (clicked.axis) axis = typeof clicked.axis === 'string' ? clicked.axis : printAxis(doc, clicked.axis);
    else axis = d.kept;
    if (axis === undefined) errors.axis = d.kind === 'hinge' ? 'Click a hole or a rod that it turns about, or use an edge or a direction.' : 'Click a face that looks the way it slides, or choose a direction.';
    if (d.kind === 'hinge' && d.way !== '') {
      const spots = d.at.map((t) => checkScalar(t, LENGTH, env));
      const wrong = spots.find((s) => !s.ok);
      if (wrong && !wrong.ok) errors.offset = wrong.message;
      else at = `(${spots.map((s) => (s.ok ? s.expr : '')).join(', ')})`;
    }
    if (!(d.kind === 'hinge' && d.round)) {
      const dim = d.kind === 'hinge' ? ANGLE : LENGTH;
      const [from, to] = [checkScalar(d.from, dim, env), checkScalar(d.to, dim, env)];
      if (!from.ok) errors.distance2 = from.message;
      if (!to.ok) errors.distance = to.message;
      if (from.ok && to.ok) {
        if (from.value >= to.value) errors.distance = d.kind === 'hinge' ? 'This must be more than From. To turn the other way, use -90 deg to 0 deg.' : 'This must be more than From.';
        range = { ...(from.value === 0 && /^0/.test(from.expr) ? {} : { from: from.expr }), to: to.expr };
      }
    }
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, line: { id: name, kind: d.kind, body, ...(other === '' ? {} : { other }), ...(axis === undefined ? {} : { axis }), ...(at === undefined ? {} : { at }), ...range } };
}
