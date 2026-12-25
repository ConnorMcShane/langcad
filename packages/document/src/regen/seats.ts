// Where a bought part sits when it was put on points of a sketch, and the way it then faces: out of the sketch, whatever way that looks.
import type { PlaneFrame, V3 } from '../contracts/kernel';
import type { SketchSeats } from '../schema/types';

export interface SolvedSeats {
  readonly places: readonly V3[];
  readonly normal: V3;
  readonly xDir: V3;
}

/** `missing` is told of a point that the sketch does not have. */
export function seatsOn(on: SketchSeats, sketch: { readonly frame: PlaneFrame; readonly points: Readonly<Record<string, { readonly x: number; readonly y: number }>> }, missing: (id: string) => never): SolvedSeats {
  const { origin, normal: n, xDir: x } = sketch.frame;
  const y: V3 = [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]];
  const places = on.spots.map((spot): V3 => {
    const all = spot.map((id) => sketch.points[id] ?? missing(id));
    const [u, v] = [all.reduce((sum, p) => sum + p.x, 0) / all.length, all.reduce((sum, p) => sum + p.y, 0) / all.length];
    return [0, 1, 2].map((k) => origin[k]! + u * x[k]! + v * y[k]!) as unknown as V3;
  });
  return { places, xDir: x, normal: on.flip ? [-n[0] || 0, -n[1] || 0, -n[2] || 0] : n };
}
