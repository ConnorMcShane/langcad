// What a part needs from the parts round it, measured on its shape: the opening for what goes through a panel, and its screw holes. The
// user sees the result before it is saved and can change it. Plain arithmetic, no React and no kernel.
import { METRIC_SETS, isoMetricHole, type OwnPart } from '@cad/document';
import { Solid, type V3 } from '@cad/engine/solid';

export type Sits = OwnPart['sits'];

export interface PartMesh {
  readonly positions: ArrayLike<number>;
  readonly indices: ArrayLike<number>;
  /** The face of each triangle. */
  readonly triangleFace: ArrayLike<number>;
}
export interface PartFace {
  readonly index: number;
  readonly geom: string;
  readonly axis?: V3;
  readonly radius?: number;
  readonly location?: V3;
}
/** The flat face that a part sits with: its middle, and the way it looks (a unit vector). */
export interface SeatFace {
  readonly middle: V3;
  readonly normal: V3;
}

const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => a.map((x) => x / Math.hypot(...a) + 0) as unknown as V3;
const tidy = (x: number): number => Number(x.toFixed(2)) + 0;
/** A width in words needs no hundredths, which a round face drawn with triangles does not have right. */
const across = (a: number, b: number): number => Number((b - a).toFixed(1));
/** A middle that is off by no more than the triangles of a round face are, is in the middle. */
const centre = (a: number, b: number): number => (Math.abs(a + b) < 0.06 ? 0 : tidy((a + b) / 2));

/** The turn into the part's own axes, row by row with the shift last: it sits at z = 0 in the middle, and looks towards +z. */
export function intoOwnAxes(seat: SeatFace, sits: Sits): number[] {
  // What sits behind a panel touches it with the face that looks out. The other two rest on a face that looks down.
  const z = unit(sits === 'behind' ? seat.normal : (seat.normal.map((v) => -v) as unknown as V3));
  // The same x as an inserted part has, so it comes back the way it was drawn.
  const start: V3 = Math.abs(z[0]) > 0.99999 ? [0, 1, 0] : [1, 0, 0];
  const x = unit(start.map((v, k) => v - dot(start, z) * z[k]!) as unknown as V3);
  const y = cross(z, x);
  return [x, y, z].flatMap((axis) => [...axis, -dot(axis, seat.middle)]);
}

export function moved(m: readonly number[], p: V3): V3 {
  return [0, 1, 2].map((r) => m[r * 4]! * p[0] + m[r * 4 + 1]! * p[1] + m[r * 4 + 2]! * p[2] + m[r * 4 + 3]!) as unknown as V3;
}

export function seatFace(mesh: PartMesh, faces: readonly PartFace[], face: number, normal: V3): SeatFace {
  const [low, high] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (let i = 0; i < mesh.indices.length; i++) {
    if (mesh.triangleFace[Math.floor(i / 3)] !== face) continue;
    for (let k = 0; k < 3; k++) {
      const v = mesh.positions[mesh.indices[i]! * 3 + k]!;
      low[k] = Math.min(low[k]!, v);
      high[k] = Math.max(high[k]!, v);
    }
  }
  const middle = low.map((x, k) => (x + high[k]!) / 2) as unknown as V3;
  const n = unit(normal);
  // The triangles of a round face are not quite even about its middle, so an axis that runs through there is taken for it.
  for (const f of faces) {
    if (f.geom !== 'cylinder' || !f.axis || !f.location || Math.abs(dot(f.axis, n)) < 0.9999) continue;
    const off = f.location.map((v, k) => v - middle[k]!) as unknown as V3;
    const aside = off.map((v, k) => v - dot(off, n) * n[k]!) as unknown as V3;
    if (Math.hypot(...aside) < 0.06) return { middle: middle.map((v, k) => v + aside[k]!) as unknown as V3, normal: n };
  }
  return { middle, normal: n };
}

/** The opening has this much more than the part, across. */
export const OPENING_ROOM = 0.5;
/** What lies nearer to the seat than this belongs to the seat (mm). */
const AT_SEAT = 0.05;
/** The mouth of a screw hole may lie this deep behind the seat (mm). */
const MOUTH_DEPTH = 3;

export type Shape = Pick<OwnPart, 'solids' | 'openings' | 'screws'>;

/** `mesh` and `faces` are as the part is drawn. */
export function measurePart(mesh: PartMesh, faces: readonly PartFace[], seat: SeatFace, sits: Sits): Shape {
  const m = intoOwnAxes(seat, sits);
  const at = Array.from({ length: mesh.positions.length / 3 }, (_, i) => moved(m, [mesh.positions[i * 3]!, mesh.positions[i * 3 + 1]!, mesh.positions[i * 3 + 2]!]));
  const range = (points: readonly V3[], k: number): [number, number] => points.reduce<[number, number]>(([a, b], p) => [Math.min(a, p[k]!), Math.max(b, p[k]!)], [Infinity, -Infinity]);
  const [xs, ys, zs] = [0, 1, 2].map((k) => range(at, k)) as [[number, number], [number, number], [number, number]];
  const box = { from: tidy(zs[0]), to: tidy(zs[1]), box: [across(...xs), across(...ys)] as const, at: [centre(...xs), centre(...ys)] as const };

  const through = sits === 'on' || sits === 'flat' ? [] : beyond(mesh, at, sits === 'behind' ? 1 : -1);
  const openings = through.length === 0 ? undefined : [openingRound(through, range(through, 0), range(through, 1))];

  const solid = Solid.of([{ faces: [{ positions: Float32Array.from(at.flat()), indices: Uint32Array.from(Array.from(mesh.indices)) }] } as never]);
  const holes = new Map<string, { at: readonly [number, number]; across: number }>();
  for (const f of faces) {
    if (!solid || f.geom !== 'cylinder' || !f.axis || !f.location || f.radius === undefined) continue;
    const axis = [0, 1, 2].map((r) => m[r * 4]! * f.axis![0] + m[r * 4 + 1]! * f.axis![1] + m[r * 4 + 2]! * f.axis![2]);
    if (Math.abs(axis[2]!) < 0.9999) continue;
    const [x, y] = moved(m, f.location);
    const own: V3[] = [];
    for (let i = 0; i < mesh.indices.length; i++) if (mesh.triangleFace[Math.floor(i / 3)] === f.index) own.push(at[mesh.indices[i]!]!);
    const [low, high] = range(own, 2);
    // Only a hole that opens towards the panel can take a screw from it. Its mouth may lie a little deeper, in a recess or behind a
    // countersink, with nothing in between.
    const mouth = low > AT_SEAT ? low : high < -AT_SEAT ? high : 0;
    if (Math.abs(mouth) > MOUTH_DEPTH || (mouth !== 0 && [0.1, 0.5, 0.9].some((k) => solid.has([x, y, mouth * k])))) continue;
    const mid = (low + high) / 2;
    const around = [0.4, 2.5, 4.6].map((w) => [Math.cos(w), Math.sin(w)] as const);
    if (!around.every(([c, s]) => !solid.has([x + (f.radius! - 0.1) * c, y + (f.radius! - 0.1) * s, mid]) && solid.has([x + (f.radius! + 0.15) * c, y + (f.radius! + 0.15) * s, mid]))) continue;
    // A counterbore is two holes on one axis: the screw goes through the narrow one.
    const key = `${tidy(x)},${tidy(y)}`;
    if ((holes.get(key)?.across ?? Infinity) > 2 * f.radius) holes.set(key, { at: [tidy(x), tidy(y)], across: 2 * f.radius });
  }
  const screws = screwsFor([...holes.values()]);
  return { solids: [box], ...(openings ? { openings } : {}), ...(screws ? { screws } : {}) };
}

/** The outline of what lies on one side of the seat: the corners of its triangles, cut off at the seat. */
function beyond(mesh: PartMesh, at: readonly V3[], side: 1 | -1): V3[] {
  const out: V3[] = [];
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const p = [0, 1, 2].map((c) => at[mesh.indices[t + c]!]!);
    p.forEach((a, i) => {
      const b = p[(i + 1) % 3]!;
      const [ha, hb] = [side * a[2] - AT_SEAT, side * b[2] - AT_SEAT];
      if (ha > 0) out.push(a);
      if (ha > 0 !== hb > 0) out.push([0, 1, 2].map((k) => a[k]! + ((b[k]! - a[k]!) * ha) / (ha - hb)) as unknown as V3);
    });
  }
  return out;
}

function openingRound(points: readonly V3[], [x0, x1]: [number, number], [y0, y1]: [number, number]): NonNullable<OwnPart['openings']>[number] {
  const [w, h, at] = [x1 - x0, y1 - y0, [centre(x0, x1), centre(y0, y1)] as const];
  const reach = Math.max(...points.map((p) => Math.hypot(p[0] - at[0], p[1] - at[1])));
  // Up to a tenth, but not for the few hundredths that a round face is off when it is drawn with triangles.
  const up = (x: number): number => Math.ceil((x + OPENING_ROOM) * 10 - 0.3) / 10;
  // A round part reaches as far to its corners as to its sides.
  return Math.abs(w - h) < 0.05 * w && reach < (Math.max(w, h) / 2) * 1.05 ? { round: up(2 * reach), at } : { box: [up(w), up(h)], at };
}

/** The screws that pass through these holes, or that cut into them. The size that most of the holes have. */
export function screwsFor(holes: readonly { readonly at: readonly [number, number]; readonly across: number }[]): OwnPart['screws'] {
  const sizeOf = (d: number): string | undefined =>
    Object.keys(METRIC_SETS).flatMap((size) => { const h = isoMetricHole(size); return h && d >= h.clearance.close - 0.25 && d <= h.clearance.loose + 0.1 ? [{ size, off: Math.abs(d - h.clearance.normal) }] : []; }).sort((a, b) => a.off - b.off)[0]?.size;
  const groups = new Map<string, (readonly [number, number])[]>();
  for (const h of holes) {
    const size = sizeOf(h.across);
    // M8 and wider is a bore for a rod or a cable, not for a screw that holds a part like this.
    if (size && Number(size.slice(1)) <= 6) groups.set(size, [...(groups.get(size) ?? []), h.at]);
  }
  const best = [...groups].sort((a, b) => b[1].length - a[1].length)[0];
  return best ? { size: best[0], at: best[1] } : undefined;
}
