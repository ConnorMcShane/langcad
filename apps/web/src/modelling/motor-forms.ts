// A motor or a servo on the flat face that is clicked (the Insert dialog). The motor knows how it is mounted: with its face on the wall
// and its shaft through it, or with its body in the wall and its shaft out. The openings it needs in the wall are made with it, as a
// sketch on the face and a cut of their own, so they can be changed like any other. Parts from the library go the same way: a control
// against the back of its panel, a key into its front, and a board on posts.

import { MOTORS, PART_LIBRARY, frameOnFace, isoMetricHole, type PartShape, type ExtrudeFeature, type Feature, type Id, type SketchConstraint, type SketchEntity, type SketchFeature, type StandardPartFeature, type TopoRef } from '@cad/document';

type V3 = readonly [number, number, number];
type V2 = readonly [number, number];
type Facing = StandardPartFeature['facing'];

export interface Triangles {
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
}

/** A flat face that looks along X, Y or Z. */
export interface Wall {
  readonly body: Id;
  readonly face: TopoRef;
  readonly normal: V3;
  readonly middle: V3;
}

export interface MotorChoice {
  /** A motor, unless it says that `size` is a name in the library. */
  readonly part?: 'motor' | 'part';
  readonly size: string;
  /** A part of the user's own, which is not in the library that comes with the app. */
  readonly own?: PartShape;
  /** From the middle of the face, along the two world axes that lie in it, in their order. */
  readonly shift: V2;
  /** In radians, about the shaft. */
  readonly turn: number;
  /** For what sits behind a panel: the face is the front of that panel, not its back. */
  readonly front?: boolean;
  /** For a board: how high its posts are. */
  readonly posts?: number;
}

/** How a part goes on a wall: which way it looks, and the holes that it needs there, from its own middle. */
interface Mount {
  readonly away: boolean;
  readonly board: boolean;
  readonly holes: readonly ({ readonly id: string; readonly at: V2 } & ({ readonly round: number } | { readonly box: V2 }))[];
  /** Where to look how thick the wall is. */
  readonly probes: readonly V2[];
}

export function mountOf(m: Pick<MotorChoice, 'part' | 'size' | 'own'>): Mount | undefined {
  if (m.part !== 'part') {
    const motor = MOTORS[m.size];
    if (!motor) return undefined;
    const { mount } = motor;
    return {
      away: mount.shaft === 'away', board: false, probes: [[0, 0], ...motor.holes.at],
      holes: ['round' in mount ? { id: 'pilot', at: [0, 0], round: mount.round } : { id: 'body', at: mount.at, box: mount.box }, ...motor.holes.at.map((at, i) => ({ id: `screw_${i + 1}`, at, round: mount.screws }))],
    };
  }
  const p: PartShape | undefined = m.own ?? PART_LIBRARY[m.size];
  if (!p) return undefined;
  const board = p.sits === 'on';
  const thread = p.screws && isoMetricHole(p.screws.size);
  const across = thread ? (board ? thread.tapDrill : thread.clearance.normal) : 0;
  const reach = ([0, 1] as const).map((k) => Math.max(...p.solids.map((s) => Math.abs(s.at?.[k] ?? 0) + ('round' in s ? s.round : s.box[k]) / 2)) * 0.8);
  const [a, b] = [reach[0]!, reach[1]!];
  return {
    away: p.sits !== 'behind', board,
    // The holes may be in the wall already, so it is looked at beside them too.
    probes: [[0, 0], [a, b], [-a, b], [-a, -b], [a, -b]],
    holes: [...(p.openings ?? []).map((o, i) => ({ ...o, id: `opening_${i + 1}`, at: o.at ?? ([0, 0] as const) })), ...(p.screws && !p.screws.back ? p.screws.at.map((at, i) => ({ id: `screw_${i + 1}`, at, round: across })) : [])],
  };
}

const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const along = (o: V3, d: V3, t: number): V3 => [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
const LETTERS = ['X', 'Y', 'Z'] as const;
const clean = (x: number): number => Number(x.toFixed(4)) + 0;
const mm = (x: number): { expr: string } => ({ expr: `${clean(x)} mm` });

/** The wall behind a flat face, or null when the face is curved or looks another way. */
export function wallOf(body: Id, ref: TopoRef | undefined, points: Iterable<V3>): Wall | null {
  const f = ref?.fingerprint;
  if (!ref || !f || f.geom !== 'plane' || !f.axis) return null;
  const k = ([0, 1, 2] as const).find((i) => Math.abs(f.axis![i]) > 0.99999);
  if (k === undefined) return null;
  const normal = [0, 1, 2].map((i) => (i === k ? Math.sign(f.axis![k]) : 0)) as unknown as V3;
  // The middle of its outline: holes that are in it already do not move it.
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (const p of points) for (const i of [0, 1, 2] as const) {
    low[i] = Math.min(low[i]!, p[i]);
    high[i] = Math.max(high[i]!, p[i]);
  }
  if (!Number.isFinite(low[0]!)) return null;
  return { body, face: ref, normal, middle: [0, 1, 2].map((i) => clean((low[i]! + high[i]!) / 2)) as unknown as V3 };
}

/** The two world axes that lie in the wall. */
export function wallAxes(wall: Wall): readonly [0 | 1 | 2, 0 | 1 | 2] {
  const [a, b] = ([0, 1, 2] as const).filter((i) => wall.normal[i] === 0);
  return [a!, b!];
}

/** Where the shaft leaves the motor, and which way it points. `thickness` is for what is clicked from the front and sits behind the wall. */
export function motorSpot(m: MotorChoice, wall: Wall, thickness = 0): { readonly place: V3; readonly facing: Facing; readonly out: V3 } {
  const [a, b] = wallAxes(wall);
  const mount = mountOf(m);
  const behind = m.front === true && mount?.away === false;
  const lift = behind ? -thickness : mount?.board ? (m.posts ?? 0) : 0;
  const place = wall.middle.map((x, i) => clean(x + (i === a ? m.shift[0] : i === b ? m.shift[1] : 0) + wall.normal[i]! * lift)) as unknown as V3;
  const sign = mount?.away || behind ? 1 : -1;
  const out = wall.normal.map((x) => x * sign + 0) as unknown as V3;
  const k = out.findIndex((x) => x !== 0) as 0 | 1 | 2;
  return { place, facing: `${out[k] < 0 ? '-' : ''}${LETTERS[k]}` as Facing, out };
}

/** A point of the motor, given from its shaft as in its data, on the wall. The same axes as the built motor has. */
function onWall(m: MotorChoice, wall: Wall): (p: V2) => V3 {
  const { place, out } = motorSpot({ ...m, posts: 0 }, wall);
  const x: V3 = out[0] !== 0 ? [0, 1, 0] : [1, 0, 0];
  const y = cross(out, x);
  const [c, s] = [Math.cos(m.turn), Math.sin(m.turn)];
  return ([u, v]) => along(along(place, x, u * c - v * s), y, u * s + v * c);
}

/** How thick the wall is where the motor goes: the deepest of the places that are looked at. Undefined when it lies beside the wall. */
export function wallThickness(m: MotorChoice, wall: Wall, mesh: Triangles): number | undefined {
  const mount = mountOf(m);
  if (!mount) return undefined;
  const at = onWall(m, wall);
  const into = wall.normal.map((x) => -x) as unknown as V3;
  const found = mount.probes.map((p) => throughFrom(at(p), into, mesh)).filter((x) => x !== undefined);
  return found.length === 0 ? undefined : clean(Math.max(...found));
}

/** How far a line runs in the solid from a point on its skin. */
function throughFrom(from: V3, dir: V3, mesh: Triangles): number | undefined {
  let near = Infinity;
  let onSkin = false;
  const point = (i: number): V3 => { const v = mesh.indices[i]! * 3; return [mesh.positions[v]!, mesh.positions[v + 1]!, mesh.positions[v + 2]!]; };
  // A little aside, so that the line does not run along the edge between two triangles.
  const o = along(from, dir[0] !== 0 ? [0, 0.6, 0.8] : dir[1] !== 0 ? [0.6, 0, 0.8] : [0.6, 0.8, 0], 0.0137);
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const [a, b, c] = [point(i), point(i + 1), point(i + 2)];
    const [e, f] = [along(b, a, -1), along(c, a, -1)];
    const p = cross(dir, f);
    const det = dot(e, p);
    if (Math.abs(det) < 1e-9) continue;
    const s = along(o, a, -1);
    const u = dot(s, p) / det;
    const q = cross(s, e);
    const v = dot(dir, q) / det;
    if (u < 0 || v < 0 || u + v > 1) continue;
    const t = dot(f, q) / det;
    if (Math.abs(t) < 0.01) onSkin = true;
    else if (t > 0) near = Math.min(near, t);
  }
  return onSkin && Number.isFinite(near) ? near : undefined;
}

/** The sketch and the cut that open the wall for the motor: for its shaft or its body, and for its screws. A board gets posts, `deep` high. */
export function motorOpenings(m: MotorChoice, wall: Wall, deep: string, of: { readonly id: Id; readonly name: string }): Feature[] {
  const mount = mountOf(m);
  if (!mount || mount.holes.length === 0) return [];
  const frame = frameOnFace(wall.middle, wall.normal);
  const across = cross(frame.normal, frame.xDir);
  const at = onWall(m, wall);
  const local = (p: V2): V2 => { const w = at(p); return [clean(dot(w, frame.xDir)), clean(dot(w, across))]; };
  const entities: SketchEntity[] = [];
  const constraints: SketchConstraint[] = [];
  const profiles: { sketchId: Id; outer: Id[]; holes: Id[][] }[] = [];
  const sketchId = `${of.id}_marks`;
  const hold = (constraint: SketchConstraint['constraint']): void => { constraints.push({ id: `k${constraints.length + 1}`, enabled: true, constraint }); };
  const point = (id: Id, p: V2): void => {
    const [x, y] = local(p);
    entities.push({ id, kind: 'point', x, y });
    hold({ kind: 'fixed', point: { entity: id, point: 'self' }, at: { x: mm(x), y: mm(y) } });
  };
  const ring = (id: Id, center: Id, d: number): void => {
    entities.push({ id, kind: 'circle', center, radius: d / 2 });
    hold({ kind: 'diameter', entity: id, value: mm(d) });
  };
  for (const h of mount.holes) {
    if ('round' in h) {
      point(`${h.id}_c`, h.at);
      ring(h.id, `${h.id}_c`, h.round);
      if (mount.board) ring(`${h.id}_post`, `${h.id}_c`, Math.ceil(h.round + 3.6));
      profiles.push(mount.board ? { sketchId, outer: [`${h.id}_post`], holes: [[h.id]] } : { sketchId, outer: [h.id], holes: [] });
      continue;
    }
    const { box: [w, d], at: [cx, cy] } = h;
    const corners: V2[] = [[cx - w / 2, cy - d / 2], [cx + w / 2, cy - d / 2], [cx + w / 2, cy + d / 2], [cx - w / 2, cy + d / 2]];
    corners.forEach((p, i) => point(`${h.id}_p${i + 1}`, p));
    const lines = corners.map((_, i) => `${h.id}_${i + 1}`);
    lines.forEach((id, i) => entities.push({ id, kind: 'line', start: `${h.id}_p${i + 1}`, end: `${h.id}_p${((i + 1) % 4) + 1}` }));
    profiles.push({ sketchId, outer: lines, holes: [] });
  }
  const sketch: SketchFeature = { id: sketchId, name: `${of.name} marks`, suppressed: false, kind: 'sketch', plane: { kind: 'face', target: wall.body, face: wall.face }, entities, constraints };
  const cut: ExtrudeFeature = {
    id: `${of.id}_${mount.board ? 'posts' : 'openings'}`, name: `${of.name} ${mount.board ? 'posts' : 'openings'}`, suppressed: false, kind: 'extrude', profiles,
    // The face looks out of the wall: a cut goes into it, posts stand on it.
    direction: { kind: 'oneSide', flip: !mount.board }, extent: { kind: 'blind', distance: { expr: deep } }, operation: mount.board ? 'join' : 'cut', target: wall.body,
  };
  return [sketch, cut];
}

/** What the user should know about the motor on this wall. */
export function motorNote(m: MotorChoice, thickness: number | undefined): string {
  const n = (x: number): string => `${Number(x.toFixed(2))} mm`;
  const motor = m.part === 'part' ? undefined : MOTORS[m.size];
  const bought: PartShape | undefined = m.part === 'part' ? m.own ?? PART_LIBRARY[m.size] : undefined;
  if (!motor && !bought) return '';
  if (thickness === undefined) return `The ${bought ? 'part' : 'motor'} lies beside this face, or over an edge of it. Shift it, or choose a larger face.`;
  if (bought) {
    if (bought.sits === 'on') return `It lies on posts, ${bought.screws ? `with ${bought.screws.size} screws. Its pins need 4 mm or more below it.` : 'and has no screw holes that the app knows of.'}`;
    return bought.panel !== undefined && thickness > bought.panel ? `The wall is ${n(thickness)} thick. This part goes through ${n(bought.panel)} at most: make the wall thinner there.` : `The wall is ${n(thickness)} thick.`;
  }
  if (!motor) return '';
  if (motor.mount.shaft === 'away' && 'round' in motor.mount) return `It stands on the wall, screws from the other side hold it, and its shaft ends ${n(motor.shaft.high)} above the wall.`;
  if (motor.mount.shaft === 'away') return `Its body goes into the wall, and its shaft stands ${n(motor.shaft.high)} out.`;
  const out = motor.shaft.high - thickness;
  return out > 0 ? `The wall is ${n(thickness)} thick, so the shaft stands ${n(out)} out on the other side.` : `The wall is ${n(thickness)} thick and the shaft is ${n(motor.shaft.high)} long: it does not come out.`;
}
