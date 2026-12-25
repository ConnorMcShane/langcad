// The Insert dialog's draft: a bought screw, nut, washer, ball bearing or threaded insert in the holes that are clicked. A click on the wall of a hole
// gives its middle line, its width and its two ends; the part sits on one of those ends. The size and the length are proposed from the
// hole and stay the user's once they are changed.

import { ANGLE, BALL_BEARINGS, INSERT_ROOM, LENGTH, METRIC_SETS, MOTORS, PART_LIBRARY, SCREW_LENGTHS, standardSizes, THREADED_INSERTS, type Feature, type ModelDocument, type PartShape, type ScrewHead, type StandardPartFeature, type TopoRef } from '@cad/document';
import { ownPartOf, unknownPart } from '../library/own-parts';
import { mountOf, motorOpenings, motorSpot, wallOf, wallThickness, type MotorChoice, type Triangles, type Wall } from './motor-forms';
import { checkScalar, fail, nameCheck, positiveLength, type BuildContext, type BuildResult, type FieldErrors, type Pick as FacePick } from './feature-forms';

export type InsertPart = StandardPartFeature['part'];
export const INSERT_PARTS: readonly { readonly id: InsertPart; readonly label: string }[] = [
  { id: 'screw', label: 'Screw' },
  { id: 'nut', label: 'Nut' },
  { id: 'washer', label: 'Washer' },
  { id: 'bearing', label: 'Ball bearing' },
  { id: 'insert', label: 'Brass insert' },
  { id: 'motor', label: 'Motor' },
  { id: 'part', label: 'From the library' },
];

type V3 = readonly [number, number, number];
type Facing = StandardPartFeature['facing'];

/** The hole a clicked round face is the wall of. */
export interface Seat {
  readonly diameter: number;
  readonly axis: 0 | 1 | 2;
  /** The middle of its lower and its upper end, along the axis. */
  readonly low: V3;
  readonly high: V3;
}

export interface StandardPartDraft {
  readonly kind: 'standardPart';
  readonly name: string;
  readonly part: StandardPartFeature['part'];
  readonly size: string;
  readonly head: ScrewHead;
  /** A length expression. For screws. */
  readonly length: string;
  /** Put it on the other end of the hole, looking the other way. */
  readonly otherEnd: boolean;
  /** Proposed from the hole until the user chooses. */
  readonly autoSize: boolean;
  readonly autoLength: boolean;
  /** For motors: from the middle of the face along its two axes, the turn about the shaft, and the openings in the wall. */
  readonly shiftA: string;
  readonly shiftB: string;
  readonly turn: string;
  readonly openings: boolean;
  /** For parts from the library: the front of the panel was clicked, and how high the posts of a board are. */
  readonly front: boolean;
  readonly posts: string;
  /** A part of the user's own: what fits it, and its stored shape. */
  readonly own?: PartShape;
  readonly file?: { readonly sha256: string };
  /** Where a stored part sits, kept until a hole is clicked. */
  readonly stored?: Spot;
}

/** Where the part sits, as the document keeps it. */
interface Spot {
  readonly places: StandardPartFeature['places'];
  /** Or the points of a sketch. */
  readonly on?: StandardPartFeature['on'];
  readonly facing: Facing;
}

const LETTERS = ['X', 'Y', 'Z'] as const;
const SAME = 0.01;

/** Goes on a flat face that is clicked, not into holes. */
export const sitsOnFace = (part: InsertPart): boolean => part === 'motor' || part === 'part';

/** "Screw 2": the next free name for a part. A part from the library is called what it is. */
export function insertName(doc: ModelDocument, part: StandardPartDraft['part'], size = ''): string {
  const label = part === 'part' && size !== '' ? (PART_LIBRARY[size]?.label ?? size).split(/[,(]/)[0]!.trim() : INSERT_PARTS.find((p) => p.id === part)?.label ?? 'Part';
  for (let n = 1; ; n++) if (!doc.features.some((f) => f.name === `${label} ${n}`)) return `${label} ${n}`;
}

/** Screws, nuts and inserts fill the holes that they are in, so they are out of the way while holes are clicked. A washer has a hole of its own. */
export function fillsHoles(doc: ModelDocument): string[] {
  return doc.features.flatMap((f) => (f.kind === 'standardPart' && (f.part === 'screw' || f.part === 'nut' || f.part === 'insert') ? [f.id] : []));
}

const MOTOR_START = { shiftA: '0 mm', shiftB: '0 mm', turn: '0 deg', openings: true, front: true, posts: '5 mm' } as const;

export function defaultStandardPartDraft(name: string): StandardPartDraft {
  return { kind: 'standardPart', name, part: 'screw', size: 'M3', head: 'socket', length: '10 mm', otherEnd: false, autoSize: true, autoLength: true, ...MOTOR_START };
}

/** The hole behind a round face, from its reference and the points of its mesh. Null when it is not round or does not lie along X, Y or Z. */
export function seatOf(ref: TopoRef | undefined, points: Iterable<V3>): Seat | null {
  const f = ref?.fingerprint;
  if (!f || f.geom !== 'cylinder' || !f.axis || !f.location || f.radius === undefined) return null;
  const axis = ([0, 1, 2] as const).find((k) => Math.abs(f.axis![k]) > 0.99999);
  if (axis === undefined) return null;
  let [low, high] = [Infinity, -Infinity];
  for (const p of points) {
    low = Math.min(low, p[axis]);
    high = Math.max(high, p[axis]);
  }
  if (!(high > low)) return null;
  const at = (x: number): V3 => f.location!.map((v, k) => (k === axis ? x : v)) as unknown as V3;
  return { diameter: 2 * f.radius, axis, low: at(low), high: at(high) };
}

/** Halves of one hole count once. */
export function oneEach(seats: readonly Seat[]): Seat[] {
  const same = (a: V3, b: V3): boolean => a.every((x, k) => Math.abs(x - b[k]!) < SAME);
  return seats.filter((s, i) => seats.findIndex((t) => t.axis === s.axis && same(t.low, s.low) && same(t.high, s.high)) === i);
}

/** The size that belongs in a hole: the largest thread that goes in, or the bearing whose outside is nearest. */
export function sizeFor(part: StandardPartDraft['part'], diameter: number): string | undefined {
  if (part === 'bearing') {
    const near = standardSizes('bearing').map((k) => [k, BALL_BEARINGS[k]!] as const).sort(([, a], [, b]) => Math.abs(a.outside - diameter) - Math.abs(b.outside - diameter))[0];
    return near && Math.abs(near[1].outside - diameter) <= 1 ? near[0] : undefined;
  }
  if (part === 'insert') {
    const near = Object.entries(THREADED_INSERTS).sort(([, a], [, b]) => Math.abs(a.hole - diameter) - Math.abs(b.hole - diameter))[0]!;
    return Math.abs(near[1].hole - diameter) <= 0.5 ? near[0] : undefined;
  }
  const sets = Object.entries(METRIC_SETS);
  // The largest that passes and is not loose; else the smallest whose thread cuts into the wall.
  return (sets.filter(([, m]) => m.d <= diameter + SAME && m.d * 1.2 >= diameter - SAME).at(-1) ?? sets.find(([, m]) => m.d > diameter && m.d <= diameter + 0.6))?.[0];
}

/** How far a countersunk head stands above the end of the hole it rests on: its sides slope at 45 degrees. */
function headRise(d: Pick<StandardPartDraft, 'part' | 'size' | 'head'>, diameter: number): number {
  const set = METRIC_SETS[d.size];
  return d.part === 'screw' && d.head === 'countersunk' && set ? Math.max(0, (set.countersunk.across - diameter) / 2) : 0;
}

/** The shortest screw in shops that goes through the hole and a nut behind it. */
export function lengthFor(size: string, head: ScrewHead, hole: Seat): number | undefined {
  const set = METRIC_SETS[size];
  if (!set) return undefined;
  // A countersunk screw is measured over its head.
  const need = hole.high[hole.axis] - hole.low[hole.axis] + set.nut.high + headRise({ part: 'screw', size, head }, hole.diameter);
  return SCREW_LENGTHS.find((l) => l >= need - SAME);
}

/** The insert that lies on the line of a hole: a screw through the hole goes into it. */
export function insertUnder(doc: ModelDocument, env: BuildContext['env'], hole: Seat): string | undefined {
  return doc.features.flatMap((f) => (f.kind === 'standardPart' && f.part === 'insert' && !f.suppressed && LETTERS[hole.axis] === f.facing.replace('-', '') ? [f] : [])).find((f) => f.places.some((p) => p.every((x, k) => {
    const c = checkScalar(x.expr, LENGTH, env);
    return k === hole.axis || (c.ok && Math.abs(c.value - hole.low[k]!) < 0.05);
  })))?.size;
}

/** The longest screw in shops that goes through the hole and does not reach past the insert behind it. */
function lengthInto(size: string, head: ScrewHead, hole: Seat): number | undefined {
  const s = THREADED_INSERTS[size]!;
  const through = hole.high[hole.axis] - hole.low[hole.axis] + headRise({ part: 'screw', size, head }, hole.diameter);
  return SCREW_LENGTHS.filter((l) => l <= through + s.length + SAME && l > through + s.length / 3).at(-1) ?? SCREW_LENGTHS.find((l) => l > through + s.length / 3);
}

/** The draft with the size and the length that the holes ask for, where the user has not chosen. */
export function proposed(d: StandardPartDraft, seats: readonly Seat[], insert?: string): StandardPartDraft {
  const first = seats[0];
  if (!first) return d;
  const size = d.autoSize ? ((d.part === 'screw' ? insert : undefined) ?? sizeFor(d.part, first.diameter) ?? d.size) : d.size;
  const deepest = seats.reduce((a, b) => (b.high[b.axis] - b.low[b.axis] > a.high[a.axis] - a.low[a.axis] ? b : a));
  const length = d.part === 'screw' && d.autoLength ? (insert === size ? lengthInto(size, d.head, deepest) : lengthFor(size, d.head, deepest)) : undefined;
  return { ...d, size, ...(length === undefined ? {} : { length: `${length} mm` }) };
}

/** A sentence when the part does not go into the hole, or is loose in it. */
export function fitNote(d: StandardPartDraft, seat: Seat): string | null {
  const wide = (x: number): string => `${Number(x.toFixed(2))} mm`;
  if (d.part === 'bearing') {
    const b = BALL_BEARINGS[d.size];
    if (!b) return null;
    if (seat.diameter < b.outside - SAME) return `The hole is ${wide(seat.diameter)} wide and this bearing ${wide(b.outside)}: it does not go in.`;
    return seat.diameter > b.outside + 0.5 ? `The hole is ${wide(seat.diameter)} wide and this bearing ${wide(b.outside)}: it is loose.` : null;
  }
  if (d.part === 'insert') {
    const s = THREADED_INSERTS[d.size];
    if (!s) return null;
    const deep = seat.high[seat.axis] - seat.low[seat.axis];
    if (Math.abs(seat.diameter - s.hole) > 0.3 + SAME) return `The hole is ${wide(seat.diameter)} wide. This insert needs ${wide(s.hole)}: ${seat.diameter < s.hole ? 'it would push the plastic out.' : 'it is loose.'}`;
    return deep < s.length + INSERT_ROOM.below - SAME ? `The hole is ${wide(deep)} deep. Make it ${wide(s.length + INSERT_ROOM.below)}, with room for the plastic that is pushed down.` : null;
  }
  const set = METRIC_SETS[d.size];
  if (!set) return null;
  if (seat.diameter < set.d - SAME) return `The hole is ${wide(seat.diameter)} wide and ${d.size} is ${wide(set.d)}: ${d.part === 'screw' ? 'its thread cuts into the wall.' : 'a screw of this size cuts into the wall.'}`;
  return seat.diameter > set.d * 1.35 ? `The hole is ${wide(seat.diameter)} wide: ${d.size} is loose in it.` : null;
}

function placed(d: StandardPartDraft, seats: readonly Seat[]): Spot {
  // An insert is flush with the upper end. A screw and a washer sit on the upper end, a nut under the lower one. A bearing lies inside, from the lower end up;
  // one with a flange sits on the upper end, as a screw does.
  const up = (d.part !== 'nut') !== d.otherEnd;
  const atHigh = d.part === 'bearing' && !BALL_BEARINGS[d.size]?.flange ? !up : up;
  const mm = (x: number): { expr: string } => ({ expr: `${Number(x.toFixed(4)) + 0} mm` });
  return {
    places: seats.map((s) => {
      const rise = headRise(d, s.diameter) * (up ? 1 : -1);
      const [x, y, z] = (atHigh ? s.high : s.low).map((v, k) => mm(k === s.axis ? v + rise : v));
      return [x!, y!, z!] as const;
    }),
    facing: `${up ? '' : '-'}${LETTERS[seats[0]!.axis]}` as Facing,
  };
}

interface FaceMesh extends Triangles {
  readonly faces: readonly { readonly firstTriangle: number; readonly triangleCount: number }[];
}
export type MotorWall = Wall & { readonly mesh: Triangles };

/** What fits the part from the library that is chosen. */
export const shapeOf = (d: Pick<StandardPartDraft, 'part' | 'size' | 'own'>): PartShape | undefined => (d.part === 'part' ? d.own ?? PART_LIBRARY[d.size] : undefined);

/** What the fields of a motor say, as numbers, or the messages beside them. */
export function motorChoice(d: StandardPartDraft, ctx: Pick<BuildContext, 'env'>): { readonly choice: MotorChoice; readonly errors: FieldErrors } {
  const errors: FieldErrors = {};
  const read = (text: string, dim: typeof LENGTH, field: 'offset' | 'angle'): number => {
    const c = checkScalar(text, dim, ctx.env);
    if (!c.ok) errors[field] = c.message;
    return c.ok ? c.value : 0;
  };
  const shift = [read(d.shiftA, LENGTH, 'offset'), read(d.shiftB, LENGTH, 'offset')] as const;
  const board = shapeOf(d)?.sits === 'on';
  const posts = board ? positiveLength(d.posts, ctx.env) : undefined;
  if (posts && !posts.ok) errors.length = posts.message;
  return { choice: { size: d.size, shift, turn: read(d.turn, ANGLE, 'angle'), ...(d.part === 'part' ? { part: 'part', ...(d.own ? { own: d.own } : {}), front: d.front, posts: posts?.ok ? posts.value : 0 } : {}) }, errors };
}

/** `wall` is undefined when no face is picked, and null for one that cannot carry a motor. */
export function buildMotor(d: StandardPartDraft, wall: MotorWall | null | undefined, ctx: BuildContext): BuildResult<StandardPartFeature> {
  const { choice, errors } = motorChoice(d, ctx);
  const nm = nameCheck(d.name);
  if (nm) errors.name = nm;
  if (!d.file && !standardSizes(d.part).includes(d.size)) errors.size = d.part === 'part' ? 'Choose a part from the list.' : 'Choose a motor from the list.';
  if (wall === null) errors.faces = 'That face is not flat, or it is slanted. Click a flat face along X, Y or Z.';
  else if (!wall && !d.stored) errors.faces = `Click the flat face that the ${d.part} sits on.`;
  const thickness = wall ? wallThickness(choice, wall, wall.mesh) : undefined;
  if (wall && thickness === undefined && shapeOf(d)?.sits === 'behind' && d.front) errors.faces = 'The part lies beside this face. Shift it, or choose a larger face.';
  let length: string | undefined;
  if (d.part === 'motor' && MOTORS[d.size]?.length !== undefined && d.length.trim() !== '') {
    const l = positiveLength(d.length, ctx.env);
    if (l.ok) length = l.expr;
    else errors.length = l.message;
  }
  if (Object.keys(errors).length > 0) return fail(errors);
  const spot = wall ? motorSpot(choice, wall, thickness) : undefined;
  const mm = (x: number): { expr: string } => ({ expr: `${x} mm` });
  const seat: Spot = spot ? { places: [[mm(spot.place[0]), mm(spot.place[1]), mm(spot.place[2])]], facing: spot.facing } : d.stored!;
  const before = ctx.doc.features.find((f) => f.id === ctx.featureId);
  return {
    ok: true,
    feature: {
      id: ctx.featureId, name: d.name.trim(), kind: 'standardPart', suppressed: before?.suppressed ?? false, part: d.part, size: d.size,
      ...(d.part === 'part' && d.file ? { file: d.file } : {}),
      ...(length === undefined ? {} : { length: { expr: length } }),
      ...seat,
      ...(choice.turn === 0 ? {} : { turn: { expr: d.turn.trim() } }),
    },
  };
}

/** The steps that go in before a new motor: the marks on the wall and the openings. */
export function openingsFor(d: StandardPartDraft, wall: MotorWall | null | undefined, ctx: BuildContext): Feature[] {
  if (!sitsOnFace(d.part) || !d.openings || !wall) return [];
  const { choice } = motorChoice(d, ctx);
  // A board stands on posts, whatever the wall is.
  const thick = mountOf(choice)?.board ? choice.posts : wallThickness(choice, wall, wall.mesh);
  return thick === undefined ? [] : motorOpenings(choice, wall, `${thick} mm`, { id: ctx.featureId, name: d.name.trim() });
}

/** `seats` has one entry for each pick: null for a face that is no hole along an axis. */
export function buildStandardPart(d: StandardPartDraft, seats: readonly (Seat | null)[], ctx: BuildContext): BuildResult<StandardPartFeature> {
  if (sitsOnFace(d.part)) return buildMotor(d, undefined, ctx);
  const errors: FieldErrors = {};
  const nm = nameCheck(d.name);
  if (nm) errors.name = nm;
  const found = oneEach(seats.filter((s) => s !== null));
  if (seats.some((s) => s === null)) errors.faces = 'One of the picked faces is not the wall of a round hole along X, Y or Z. Remove it.';
  else if (found.some((s) => s.axis !== found[0]!.axis)) errors.faces = 'These holes go different ways. Insert the parts for each direction on their own.';
  else if (found.length === 0 && !d.stored) errors.faces = 'Click the wall of a hole in the view.';
  if (!standardSizes(d.part).includes(d.size)) errors.size = 'Choose a size from the list.';
  let length: string | undefined;
  if (d.part === 'screw') {
    const l = positiveLength(d.length, ctx.env);
    if (l.ok) length = l.expr;
    else errors.length = l.message;
  }
  if (Object.keys(errors).length > 0) return fail(errors);
  const seat = found.length > 0 ? placed(d, found) : d.stored!;
  const before = ctx.doc.features.find((f) => f.id === ctx.featureId);
  const turn = before?.kind === 'standardPart' ? before.turn : undefined;
  return {
    ok: true,
    feature: {
      id: ctx.featureId,
      name: d.name.trim(),
      kind: 'standardPart',
      suppressed: before?.suppressed ?? false,
      part: d.part,
      size: d.size,
      ...(d.part === 'screw' ? { head: d.head } : {}),
      ...(length === undefined ? {} : { length: { expr: length } }),
      ...seat,
      ...(turn ? { turn } : {}),
    },
  };
}

export function draftFromStandardPart(f: StandardPartFeature): StandardPartDraft {
  return { kind: 'standardPart', name: f.name, part: f.part, size: f.size, head: f.head ?? 'socket', length: f.length?.expr ?? '', otherEnd: false, autoSize: false, autoLength: false, ...MOTOR_START, ...(f.turn ? { turn: f.turn.expr } : {}), openings: false, ...(f.file ? { file: f.file, own: ownPartOf(f.file.sha256) ?? unknownPart(f.size) } : {}), stored: { places: f.places, facing: f.facing, ...(f.on ? { on: f.on } : {}) } };
}

/** The seat of a pick on the body as it is shown. */
export function seatOfPick(pick: FacePick, ctx: BuildContext, mesh: FaceMesh | undefined): Seat | null {
  return seatOf(ctx.refOf(pick, 'face'), pointsOf(pick, mesh));
}

/** The flat wall of a pick on the body as it is shown. */
export function wallOfPick(pick: FacePick, ctx: BuildContext, mesh: FaceMesh | undefined): MotorWall | null {
  const wall = wallOf(pick.bodyId, ctx.refOf(pick, 'face'), pointsOf(pick, mesh));
  return wall && mesh ? { ...wall, mesh } : null;
}

function pointsOf(pick: FacePick, mesh: FaceMesh | undefined): V3[] {
  const face = mesh?.faces[pick.index];
  if (!mesh || !face) return [];
  const points: V3[] = [];
  for (let i = face.firstTriangle * 3; i < (face.firstTriangle + face.triangleCount) * 3; i++) {
    const v = mesh.indices[i]! * 3;
    points.push([mesh.positions[v]!, mesh.positions[v + 1]!, mesh.positions[v + 2]!]);
  }
  return points;
}
