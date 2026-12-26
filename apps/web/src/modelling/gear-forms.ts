// The Gears dialog in plain data: where the first wheel goes, from the faces that are clicked, and the lines of the program it makes.

import { ANGLE, beltLength, compileProgram, drawnWheels, GT2, LENGTH, withGears, type DrawnWheel, type Env, type GearChoice, type GearKind } from '@cad/document';
import { checkScalar, positiveLength } from './feature-forms';
import type { Triangles, Wall } from './motor-forms';
import type { Seat } from './standard-part-forms';

export const GEAR_KINDS: readonly { readonly id: GearKind; readonly label: string; readonly says: string; readonly one: string; readonly two: string }[] = [
  { id: 'gears', label: 'Two gears', says: 'The teeth run in each other. The second one turns the other way, and slower when it has more teeth.', one: 'First gear', two: 'Second gear' },
  { id: 'rack', label: 'Gear and rack', says: 'The gear pushes a straight bar with teeth: a turn becomes a slide.', one: 'Gear', two: 'Rack' },
  { id: 'belt', label: 'Pulleys and a belt', says: 'A GT2 belt turns two shafts that are further apart, the same way round. The length of the belt says how far.', one: 'First pulley', two: 'Second pulley' },
  { id: 'planets', label: 'Planetary gears', says: 'The sun in the middle turns three planets. They roll round inside a ring that stands still, and take a carrier along, slowly and the same way round.', one: 'Sun', two: 'Planets' },
  { id: 'worm', label: 'Worm and wheel', says: 'Very slow and strong: one turn of the worm moves the wheel by one tooth, and the wheel cannot turn it back.', one: 'Worm', two: 'Wheel' },
];

export type AxisLetter = 'X' | 'Y' | 'Z';

export interface GearDraft {
  readonly kind: GearKind;
  /** The wheel in the model that the new one runs with, by its name in the program. Empty: both are new. */
  readonly runsWith: string;
  readonly axis: AxisLetter;
  readonly at: readonly [string, string];
  readonly start: string;
  readonly module: string;
  readonly thick: string;
  readonly long: string;
  readonly teeth1: string;
  readonly teeth2: string;
  /** Empty: no bore. */
  readonly bore1: string;
  readonly bore2: string;
  readonly toward: string;
  /** Empty: the shortest one that keeps the pulleys apart. */
  readonly belt: string;
}

export const NEW_GEARS: GearDraft = {
  kind: 'gears', runsWith: '', axis: 'Z', at: ['0 mm', '0 mm'], start: '0 mm', module: '1.5 mm', thick: '8 mm', long: '40 mm',
  teeth1: '20', teeth2: '40', bore1: '5.1 mm', bore2: '5.1 mm', toward: '0 deg', belt: '',
};

/** The usual sizes of a kind that is chosen. */
export const usualFor = (kind: GearKind): Partial<GearDraft> =>
  kind === 'belt' ? { teeth1: '20', teeth2: '60' } : kind === 'worm' ? { teeth2: '30' } : kind === 'planets' ? { teeth1: '15', teeth2: '15' } : kind === 'rack' ? { teeth1: '18', teeth2: '20', toward: '-90 deg' } : { teeth1: '20', teeth2: '40', toward: '0 deg' };

const LETTERS = ['X', 'Y', 'Z'] as const;
const ACROSS = { X: ['Y', 'Z'], Y: ['X', 'Z'], Z: ['X', 'Y'] } as const;
/** The two directions that a place on the line is given in. */
export const acrossOf = (axis: AxisLetter): readonly [AxisLetter, AxisLetter] => ACROSS[axis];

const mm = (x: number): string => `${Number(x.toFixed(3)) + 0} mm`;

/** Whether a round face is the outside of a rod, and not the wall of a hole: its triangles look away from its middle line. */
export function isRod(seat: Seat, mesh: Triangles, first: number, count: number): boolean {
  let out = 0;
  for (let i = first * 3; i < (first + count) * 3; i += 3) {
    const [a, b, c] = [0, 1, 2].map((m) => [0, 1, 2].map((k) => mesh.positions[mesh.indices[i + m]! * 3 + k]!)) as [number[], number[], number[]];
    const [e, f] = [b.map((x, k) => x - a[k]!), c.map((x, k) => x - a[k]!)];
    const n = [e[1]! * f[2]! - e[2]! * f[1]!, e[2]! * f[0]! - e[0]! * f[2]!, e[0]! * f[1]! - e[1]! * f[0]!];
    out += n.reduce((s, x, k) => (k === seat.axis ? s : s + x * (a[k]! - seat.low[k]!)), 0);
  }
  return out > 0;
}

/** A round face gives the line and the bore, a flat one the height. On its own a rod carries the wheel at its end, and a hole has it on top. */
export function spotOf(round: (Seat & { readonly rod: boolean }) | undefined, flat: Wall | undefined, long: number, otherEnd: boolean): Partial<GearDraft> | null {
  const k = round?.axis ?? flat?.normal.findIndex((x) => x !== 0);
  if (k === undefined || k < 0) return null;
  const middle = round?.low ?? flat!.middle;
  const [a, b] = [0, 1, 2].filter((i) => i !== k) as [number, number];
  const seat = flat && flat.normal[k as 0] !== 0 ? flat : undefined;
  const start = seat ? (seat.normal[k as 0] > 0 !== otherEnd ? seat.middle[k as 0] : seat.middle[k as 0] - long)
    : round!.rod ? (otherEnd ? round!.low[round!.axis] : round!.high[round!.axis] - long)
    : otherEnd ? round!.low[round!.axis] - long : round!.high[round!.axis];
  return { axis: LETTERS[k]!, at: [mm(middle[a as 0]), mm(middle[b as 0])], start: mm(start), ...(round ? { bore1: mm(round.diameter + (round.rod ? 0.1 : 0)) } : {}) };
}

export type GearField = 'at0' | 'at1' | 'start' | 'module' | 'thick' | 'long' | 'teeth1' | 'teeth2' | 'bore1' | 'bore2' | 'toward' | 'belt' | 'runsWith';
export interface GearPlan {
  readonly errors: Readonly<Partial<Record<GearField, string>>>;
  /** The program with the new lines, when the fields are good. */
  readonly next?: string;
  /** What the language says against it, such as a belt that is too short. */
  readonly refusal?: string;
  /** What comes out, in words. */
  readonly facts: readonly string[];
  readonly belt?: string;
}

/** The wheels that a new one of this kind can run with. */
export function wheelsFor(source: string, kind: GearKind): DrawnWheel[] {
  return kind === 'worm' || kind === 'planets' ? [] : drawnWheels(source).filter((w) => w.shape === (kind === 'belt' ? 'pulley' : 'gear'));
}

const count = (text: string, least: number): number | string => {
  const n = Number(text.trim());
  return Number.isInteger(n) && n >= least && n <= 400 ? n : `Enter a whole number from ${least} to 400.`;
};

export function planGears(d: GearDraft, source: string, env: Env): GearPlan {
  const errors: Partial<Record<GearField, string>> = {};
  const long = (text: string, field: GearField, positive = true): string => {
    const c = positive ? positiveLength(text, env) : checkScalar(text, LENGTH, env);
    if (!c.ok) errors[field] = c.message;
    return c.ok ? c.expr : '';
  };
  const teeth = (text: string, field: GearField, least: number): number => {
    const n = count(text, least);
    if (typeof n === 'string') errors[field] = n;
    return typeof n === 'string' ? NaN : n;
  };
  const hole = (text: string, field: GearField): { readonly bore?: string } => (text.trim() === '' ? {} : { bore: long(text, field) });
  const old = d.runsWith === '' ? undefined : wheelsFor(source, d.kind).find((w) => w.ref === d.runsWith);
  if (d.runsWith !== '' && !old) errors.runsWith = 'That one is not there any more. Choose another one.';
  const least = d.kind === 'belt' ? 10 : 6;
  const z2 = teeth(d.teeth2, 'teeth2', d.kind === 'rack' ? 2 : least);
  let first: GearChoice['first'];
  let z1: number | undefined;
  if (old) first = old;
  else {
    z1 = d.kind === 'worm' ? 1 : teeth(d.teeth1, 'teeth1', least);
    first = {
      axis: d.axis, at: [long(d.at[0], 'at0', false), long(d.at[1], 'at1', false)], start: long(d.start, 'start', false), teeth: String(z1), ...hole(d.bore1, 'bore1'),
      thick: long(d.thick, 'thick'), module: d.kind === 'belt' ? '' : long(d.module, 'module'), long: d.kind === 'worm' ? long(d.long, 'long') : '',
    };
    if (d.kind === 'belt' && !errors.thick) {
      const t = positiveLength(d.thick, env);
      if (t.ok && t.value < 6) errors.thick = 'The belt is 6 mm wide: make the pulleys 6 mm or more.';
    }
  }
  if (d.kind === 'planets') {
    if (d.bore2.trim() === '') errors.bore2 = 'Each planet turns on a pin: give it a bore.';
    // Only then the teeth of all three fit between sun and ring.
    const sum = (z1 ?? 0) + z2;
    if (Number.isInteger(sum) && sum % 3 !== 0) errors.teeth2 = `Sun and planet together need a number that can be divided by 3, for three planets: ${z2 - (sum % 3) >= least ? `${z2 - (sum % 3)} or ` : ''}${z2 + 3 - (sum % 3)} fits.`;
    else if (sum * Math.sin(Math.PI / 3) <= z2 + 2.2) errors.teeth2 = 'The planets would run into each other: give them fewer teeth, or the sun more.';
  }
  const angle = checkScalar(d.toward, ANGLE, env);
  if (!angle.ok && d.kind !== 'worm' && d.kind !== 'planets') errors.toward = angle.message;
  const usual = d.kind !== 'belt' ? undefined : mm(shortBelt(z1 ?? toothCount(source, old), z2));
  const belt = d.kind !== 'belt' ? undefined : d.belt.trim() === '' ? usual : long(d.belt, 'belt');
  if (Object.keys(errors).length > 0) return { errors, facts: [], ...(usual ? { belt: usual } : {}) };
  const next = withGears(source, { kind: d.kind, first, teeth: String(z2), ...(d.kind === 'rack' ? {} : hole(d.bore2, 'bore2')), ...(angle.ok ? { toward: angle.expr } : {}), ...(belt ? { belt } : {}) });
  if (Object.keys(errors).length > 0) return { errors, facts: [], ...(usual ? { belt: usual } : {}) };
  const said = compileProgram(next);
  const wrong = said.diagnostics.find((x) => x.severity === 'error');
  return { errors, next, ...(wrong ? { refusal: `${wrong.message[0]!.toUpperCase()}${wrong.message.slice(1)}.${wrong.hint ? ` ${wrong.hint}` : ''}` } : {}), facts: wrong ? [] : factsOf(said, d.kind), ...(usual ? { belt: usual } : {}) };
}

/** The shortest belt, in steps of 10 mm, that leaves some room between the two pulleys. */
function shortBelt(z1: number, z2: number): number {
  const [a, b] = [z1, z2].map((z) => (z * GT2.pitch) / (2 * Math.PI)) as [number, number];
  return Number.isFinite(a + b) ? Math.ceil(beltLength(a, b, a + b + 8) / 10) * 10 : 200;
}

/** The teeth of a pulley that is there: from the ratio it would give, as they may be a formula. */
function toothCount(source: string, wheel: DrawnWheel | undefined): number {
  if (!wheel) return NaN;
  const j = compileProgram(withGears(source, { kind: 'belt', first: wheel, teeth: '100', belt: '2000 mm' })).joints.at(-1);
  return j?.kind === 'gears' ? Math.round(Math.abs(j.ratio) * 100) : NaN;
}

function factsOf(said: ReturnType<typeof compileProgram>, kind: GearKind): string[] {
  const j = said.joints.at(-1);
  if (j?.kind !== 'gears') return [];
  if (kind === 'planets') {
    const [sun, ring] = [said.joints.findLast((x) => x.kind === 'gears' && x.body === j.by && x.teeth), j.teeth![1]];
    const z = sun?.kind === 'gears' ? sun.teeth![0] : NaN;
    return [`The ring has ${ring} teeth. One turn of the carrier takes ${Number(((z + ring) / z).toFixed(2))} turns of the sun.`];
  }
  if (kind === 'rack') return [`One turn moves the rack by ${Number((2 * Math.PI * Math.abs(j.ratio)).toFixed(1))} mm.`];
  const point = (a: typeof j.axis): { readonly x: number; readonly y: number } | undefined => {
    if (a.kind !== 'gear') return undefined;
    const sk = said.document.features.find((f) => f.id === a.sketchId);
    const p = sk?.kind === 'sketch' ? sk.entities.find((e) => e.id === a.pointId) : undefined;
    return p?.kind === 'point' ? p : undefined;
  };
  const [p, q] = [point(j.axis), point(j.byAxis)];
  const turns = Math.abs(j.ratio);
  const ratio = turns > 1.0005 ? `the second one turns ${Number(turns.toFixed(2))} times` : turns < 0.9995 ? `one turn of the second one takes ${Number((1 / turns).toFixed(2))} turns of the first` : 'both turn equally fast';
  return [...(p && q && kind !== 'worm' ? [`The two shafts are ${Number(Math.hypot(p.x - q.x, p.y - q.y).toFixed(2))} mm apart.`] : []), `${ratio[0]!.toUpperCase()}${ratio.slice(1)}.`];
}
