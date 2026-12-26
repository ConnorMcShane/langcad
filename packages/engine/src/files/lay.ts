// Parts laid out for the printer: each one the way up it prints best, standing on the plate, side by side. What does not fit on one plate
// goes on the next, beside it. Arithmetic on triangles only, so it runs in the export worker.

import { waysUp, wayToPrint, type Up } from '../way-up';

/** The size of the printer (mm). */
export interface Plate {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

type V3 = readonly [number, number, number];
/** Each axis of the turned part is an axis of the drawn one, with its sign. So the numbers stay exact, and what touched still touches. */
type Turn = readonly [readonly [0 | 1 | 2, 1 | -1], readonly [0 | 1 | 2, 1 | -1], readonly [0 | 1 | 2, 1 | -1]];
const TURNS: Readonly<Record<Up, Turn>> = {
  z: [[0, 1], [1, 1], [2, 1]],
  '-z': [[0, 1], [1, -1], [2, -1]],
  x: [[2, -1], [1, 1], [0, 1]],
  '-x': [[2, 1], [1, 1], [0, -1]],
  y: [[0, 1], [2, -1], [1, 1]],
  '-y': [[0, 1], [2, 1], [1, -1]],
};
/** Room between two parts, for a brim or a clip of the plate, and at the edge of the plate (mm). */
const GAP = 5;
const EDGE = 3;

export interface Laid {
  /** The part turned, where it was drawn. */
  readonly positions: Float32Array;
  /** How far it then goes to its place on the plate. */
  readonly shift: V3;
  readonly up: Up;
  /** The first plate is 0. */
  readonly plate: number;
}

const turned = (p: Float32Array, turn: Turn): Float32Array => {
  const out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) out[i + k] = turn[k]![1] * p[i + turn[k]![0]]!;
  return out;
};

export function layOut(meshes: readonly { readonly positions: Float32Array; readonly indices: Uint32Array }[], plate: Plate): Laid[] {
  const [wide, deep] = [plate.x - 2 * EDGE, plate.y - 2 * EDGE];
  const parts = meshes.map((mesh, index) => {
    const size = [0, 1, 2].map((k) => {
      let [low, high] = [Infinity, -Infinity];
      for (let i = k; i < mesh.positions.length; i += 3) {
        low = Math.min(low, mesh.positions[i]!);
        high = Math.max(high, mesh.positions[i]!);
      }
      return { low, high };
    });
    const across = (up: Up): V3 => TURNS[up].map(([k]) => size[k]!.high - size[k]!.low) as unknown as V3;
    const fits = ([w, d, h]: V3): boolean => h <= plate.z && ((w <= wide && d <= deep) || (w <= deep && d <= wide));
    const ways = waysUp([mesh]);
    const possible = ways.filter((w) => fits(across(w.up)));
    const up = wayToPrint(possible.length > 0 ? possible : ways);
    let turn = TURNS[up];
    let [w, d] = across(up);
    // A quarter turn on the plate: when it only fits so, and else to lie along the front, so that all lie one way.
    if ((w > wide || d > deep || d > w) && d <= wide && w <= deep) {
      turn = [[turn[1][0], -turn[1][1] as 1 | -1], turn[0], turn[2]];
      [w, d] = [d, w];
    }
    const low = turn.map(([k, s]) => (s > 0 ? size[k]!.low : -size[k]!.high)) as unknown as V3;
    return { index, up, w, d, low, positions: turned(mesh.positions, turn) };
  });
  const out: Laid[] = [];
  // The largest first, each on the first plate with room: in a corner that the parts before it left, the nearest to the front.
  const plates: { x: number; y: number; w: number; d: number }[][] = [];
  for (const p of [...parts].sort((a, b) => b.w * b.d - a.w * a.d || a.index - b.index)) {
    let spot: { x: number; y: number } | undefined;
    let at = 0;
    for (; at < plates.length && !spot; at++) {
      const taken = plates[at]!;
      const [xs, ys] = [[0, ...taken.map((t) => t.x + t.w + GAP)], [0, ...taken.map((t) => t.y + t.d + GAP)]];
      for (const y of ys) for (const x of xs) {
        if (x + p.w > wide || y + p.d > deep || (spot && (y > spot.y || (y === spot.y && x >= spot.x)))) continue;
        if (taken.every((t) => x >= t.x + t.w + GAP || t.x >= x + p.w + GAP || y >= t.y + t.d + GAP || t.y >= y + p.d + GAP)) spot = { x, y };
      }
    }
    if (spot) at -= 1;
    else plates.push([]);
    const { x, y } = spot ?? { x: 0, y: 0 };
    plates[at]!.push({ x, y, w: p.w, d: p.d });
    out[p.index] = { positions: p.positions, up: p.up, plate: at, shift: [at * plate.x * 1.2 + EDGE + x - p.low[0], EDGE + y - p.low[1], -p.low[2]] };
  }
  return out;
}
