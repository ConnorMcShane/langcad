// The print check's marks in the view (P7-05): one point for each thin wall, each small hole and each overhang, drawn over the
// bodies in its own colour. An overlay: it is drawn after the bodies, with depth cleared, so the marks stay visible on a
// part's far side. Nothing here changes the model.
import { BufferGeometry, Group, Points, PointsMaterial, Vector3 } from 'three';
import type { ViewportOverlay } from '../viewport/overlay-stack';

export type MarkKind = 'wall' | 'hole' | 'overhang';

export interface PrintMark {
  readonly kind: MarkKind;
  readonly at: readonly [number, number, number];
}

/** The colour of each kind of mark. Walls are red, holes orange, overhangs blue. */
export const MARK_COLOR: Readonly<Record<MarkKind, number>> = { wall: 0xe5484d, hole: 0xf5a524, overhang: 0x3e63dd };

export class PrintMarksView implements ViewportOverlay {
  readonly object = new Group();
  readonly #points = new Map<MarkKind, Points>();

  constructor() {
    for (const kind of ['wall', 'hole', 'overhang'] as const) {
      const material = new PointsMaterial({ color: MARK_COLOR[kind], size: 11, sizeAttenuation: false, depthTest: false, transparent: true });
      const points = new Points(new BufferGeometry(), material);
      points.renderOrder = 12;
      points.frustumCulled = false;
      points.visible = false;
      this.#points.set(kind, points);
      this.object.add(points);
    }
  }

  /** Shows the marks, replacing any shown before. An empty list hides them all. */
  setMarks(marks: readonly PrintMark[]): void {
    for (const kind of ['wall', 'hole', 'overhang'] as const) {
      const points = this.#points.get(kind)!;
      const at = marks.filter((m) => m.kind === kind).flatMap((m) => [...m.at]);
      if (at.length === 0) {
        points.visible = false;
        continue;
      }
      // A new geometry each time: one that is used again keeps its size, so old marks would stay and new ones be left out.
      points.geometry.dispose();
      points.geometry = new BufferGeometry().setFromPoints(chunkToVectors(at));
      points.visible = true;
    }
  }

  /** How many marks are shown, by kind; for checks of what the view shows. */
  count(): Record<MarkKind, number> {
    const out: Record<MarkKind, number> = { wall: 0, hole: 0, overhang: 0 };
    for (const kind of ['wall', 'hole', 'overhang'] as const) {
      const points = this.#points.get(kind)!;
      if (points.visible) out[kind] = (points.geometry.getAttribute('position')?.count ?? 0);
    }
    return out;
  }

  dispose(): void {
    for (const points of this.#points.values()) {
      points.geometry.dispose();
      (points.material as PointsMaterial).dispose();
    }
    this.#points.clear();
  }
}

function chunkToVectors(flat: readonly number[]): Vector3[] {
  const out: Vector3[] = [];
  for (let i = 0; i + 2 < flat.length; i += 3) out.push(new Vector3(flat[i]!, flat[i + 1]!, flat[i + 2]!));
  return out;
}
