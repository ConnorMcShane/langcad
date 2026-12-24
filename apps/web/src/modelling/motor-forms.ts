// A motor or a servo on the flat face that is clicked (the Insert dialog). The motor knows how it is mounted: with its face on the wall
// and its shaft through it, or with its body in the wall and its shaft out. The openings it needs in the wall are made with it, as a
// sketch on the face and a cut of their own, so they can be changed like any other.

import { MOTORS, frameOnFace, type ExtrudeFeature, type Feature, type Id, type SketchConstraint, type SketchEntity, type SketchFeature, type StandardPartFeature, type TopoRef } from '@cad/document';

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
  readonly size: string;
  /** From the middle of the face, along the two world axes that lie in it, in their order. */
  readonly shift: V2;
  /** In radians, about the shaft. */
  readonly turn: number;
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

/** Where the shaft leaves the motor, and which way it points. */
export function motorSpot(m: MotorChoice, wall: Wall): { readonly place: V3; readonly facing: Facing; readonly out: V3 } {
  const [a, b] = wallAxes(wall);
  const place = wall.middle.map((x, i) => clean(x + (i === a ? m.shift[0] : i === b ? m.shift[1] : 0))) as unknown as V3;
  const sign = MOTORS[m.size]?.mount.shaft === 'away' ? 1 : -1;
  const out = wall.normal.map((x) => x * sign + 0) as unknown as V3;
  const k = out.findIndex((x) => x !== 0) as 0 | 1 | 2;
  return { place, facing: `${out[k] < 0 ? '-' : ''}${LETTERS[k]}` as Facing, out };
}

/** A point of the motor, given from its shaft as in its data, on the wall. The same axes as the built motor has. */
function onWall(m: MotorChoice, wall: Wall): (p: V2) => V3 {
  const { place, out } = motorSpot(m, wall);
  const x: V3 = out[0] !== 0 ? [0, 1, 0] : [1, 0, 0];
  const y = cross(out, x);
  const [c, s] = [Math.cos(m.turn), Math.sin(m.turn)];
  return ([u, v]) => along(along(place, x, u * c - v * s), y, u * s + v * c);
}

/** How thick the wall is where the motor goes: the deepest of the places that are looked at. Undefined when it lies beside the wall. */
export function wallThickness(m: MotorChoice, wall: Wall, mesh: Triangles): number | undefined {
  const motor = MOTORS[m.size];
  if (!motor) return undefined;
  const at = onWall(m, wall);
  const into = wall.normal.map((x) => -x) as unknown as V3;
  const found = [[0, 0] as const, ...motor.holes.at].map((p) => throughFrom(at(p), into, mesh)).filter((x) => x !== undefined);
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

/** The sketch and the cut that open the wall for the motor: for its shaft or its body, and for its screws. */
export function motorOpenings(m: MotorChoice, wall: Wall, deep: string, of: { readonly id: Id; readonly name: string }): Feature[] {
  const motor = MOTORS[m.size];
  if (!motor) return [];
  const frame = frameOnFace(wall.middle, wall.normal);
  const across = cross(frame.normal, frame.xDir);
  const at = onWall(m, wall);
  const local = (p: V2): V2 => { const w = at(p); return [clean(dot(w, frame.xDir)), clean(dot(w, across))]; };
  const entities: SketchEntity[] = [];
  const constraints: SketchConstraint[] = [];
  const profiles: { sketchId: Id; outer: Id[]; holes: [] }[] = [];
  const sketchId = `${of.id}_marks`;
  const hold = (constraint: SketchConstraint['constraint']): void => { constraints.push({ id: `k${constraints.length + 1}`, enabled: true, constraint }); };
  const point = (id: Id, p: V2): void => {
    const [x, y] = local(p);
    entities.push({ id, kind: 'point', x, y });
    hold({ kind: 'fixed', point: { entity: id, point: 'self' }, at: { x: mm(x), y: mm(y) } });
  };
  const circle = (id: Id, p: V2, d: number): void => {
    point(`${id}_c`, p);
    entities.push({ id, kind: 'circle', center: `${id}_c`, radius: d / 2 });
    hold({ kind: 'diameter', entity: id, value: mm(d) });
    profiles.push({ sketchId, outer: [id], holes: [] });
  };
  if ('round' in motor.mount) circle('pilot', [0, 0], motor.mount.round);
  else {
    const { box: [w, h], at: [cx, cy] } = motor.mount;
    const corners: V2[] = [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]];
    corners.forEach((p, i) => point(`body_p${i + 1}`, p));
    const lines = corners.map((_, i) => `body_${i + 1}`);
    lines.forEach((id, i) => entities.push({ id, kind: 'line', start: `body_p${i + 1}`, end: `body_p${((i + 1) % 4) + 1}` }));
    profiles.push({ sketchId, outer: lines, holes: [] });
  }
  motor.holes.at.forEach((p, i) => circle(`screw_${i + 1}`, p, motor.mount.screws));
  const sketch: SketchFeature = { id: sketchId, name: `${of.name} marks`, suppressed: false, kind: 'sketch', plane: { kind: 'face', target: wall.body, face: wall.face }, entities, constraints };
  const cut: ExtrudeFeature = {
    id: `${of.id}_openings`, name: `${of.name} openings`, suppressed: false, kind: 'extrude', profiles,
    // Into the wall: the face looks out of it.
    direction: { kind: 'oneSide', flip: true }, extent: { kind: 'blind', distance: { expr: deep } }, operation: 'cut', target: wall.body,
  };
  return [sketch, cut];
}

/** What the user should know about the motor on this wall. */
export function motorNote(m: MotorChoice, thickness: number | undefined): string {
  const motor = MOTORS[m.size];
  if (!motor) return '';
  if (thickness === undefined) return 'The motor lies beside this face, or over an edge of it. Shift it, or choose a larger face.';
  const n = (x: number): string => `${Number(x.toFixed(2))} mm`;
  if (motor.mount.shaft === 'away') return `Its body goes into the wall, and its shaft stands ${n(motor.shaft.high)} out.`;
  const out = motor.shaft.high - thickness;
  return out > 0 ? `The wall is ${n(thickness)} thick, so the shaft stands ${n(out)} out on the other side.` : `The wall is ${n(thickness)} thick and the shaft is ${n(motor.shaft.high)} long: it does not come out.`;
}
