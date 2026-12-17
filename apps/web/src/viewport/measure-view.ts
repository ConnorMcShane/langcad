// The drawn result of Measure: the shortest segment between the two picks, with its end marks and its value in a label.
// It is an overlay (drawn after the bodies, on top). The label is placed on the screen each frame by writing its style,
// not by rendering React, so a camera move costs no component renders.
import { BufferGeometry, Group, Line, LineBasicMaterial, Points, PointsMaterial, Vector3 } from 'three';
import type { OverlayView, ViewportOverlay } from './overlay-stack';

type Vec3 = readonly [number, number, number];

const LINE_COLOR = 0xf5a524;

export class MeasureView implements ViewportOverlay {
  readonly object = new Group();
  private readonly lineGeometry = new BufferGeometry();
  private readonly lineMaterial = new LineBasicMaterial({ color: LINE_COLOR, depthTest: false, transparent: true });
  private readonly line: Line;
  private readonly marksGeometry = new BufferGeometry();
  private readonly marksMaterial = new PointsMaterial({ color: LINE_COLOR, size: 7, sizeAttenuation: false, depthTest: false, transparent: true });
  private readonly marks: Points;
  private readonly label: HTMLDivElement;
  private readonly container: HTMLElement;
  /** The numbered marks on the picks (1 and 2), each at its anchor point. */
  private badges: { el: HTMLDivElement; p: Vec3 }[] = [];
  private segment: readonly [Vec3, Vec3] | null = null;
  private mid: Vec3 | null = null;

  constructor(container: HTMLElement) {
    this.container = container;
    this.line = new Line(this.lineGeometry, this.lineMaterial);
    this.marks = new Points(this.marksGeometry, this.marksMaterial);
    this.line.renderOrder = 10;
    this.marks.renderOrder = 11;
    // The geometry is filled after it is first drawn, so its bounding sphere would be empty: never cull it.
    this.line.frustumCulled = false;
    this.marks.frustumCulled = false;
    this.line.visible = false;
    this.marks.visible = false;
    this.object.add(this.line, this.marks);
    this.label = document.createElement('div');
    this.label.className = 'measure-label-float';
    this.label.dataset.testid = 'measure-view-label';
    this.label.hidden = true;
    container.appendChild(this.label);
  }

  /** Shows the segment and its text, or hides them when `segment` is null. */
  show(segment: readonly [Vec3, Vec3] | null, text: string): void {
    this.segment = segment;
    this.label.textContent = text;
    if (!segment) {
      this.line.visible = false;
      this.marks.visible = false;
      this.label.hidden = true;
      this.mid = null;
      return;
    }
    this.lineGeometry.setFromPoints([new Vector3(...segment[0]), new Vector3(...segment[1])]);
    this.marksGeometry.setFromPoints([new Vector3(...segment[0]), new Vector3(...segment[1])]);
    this.mid = [(segment[0][0] + segment[1][0]) / 2, (segment[0][1] + segment[1][1]) / 2, (segment[0][2] + segment[1][2]) / 2];
    this.line.visible = true;
    this.marks.visible = true;
    this.label.hidden = false;
  }

  /** Replaces the numbered marks: one per pick, at its anchor (the face centre, the edge midpoint or the vertex). */
  setBadges(list: readonly { n: number; p: Vec3 }[]): void {
    for (const b of this.badges) b.el.remove();
    this.badges = list.map(({ n, p }) => {
      const el = document.createElement('div');
      el.className = 'measure-badge';
      el.textContent = String(n);
      el.dataset.testid = `measure-badge-${n}`;
      this.container.appendChild(el);
      return { el, p };
    });
  }

  update(view: OverlayView): void {
    for (const b of this.badges) {
      const q = new Vector3(...b.p).project(view.camera);
      const x = ((q.x + 1) / 2) * view.width;
      const y = ((1 - q.y) / 2) * view.height;
      // Offset up and to the right of the anchor, so the mark does not cover the anchor or the value's label.
      b.el.style.transform = `translate(${Math.round(x + 12)}px, ${Math.round(y - 12)}px) translate(-50%, -50%)`;
    }
    if (!this.segment || !this.mid) return;
    const p = new Vector3(...this.mid).project(view.camera);
    const x = ((p.x + 1) / 2) * view.width;
    const y = ((1 - p.y) / 2) * view.height;
    this.label.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -50%)`;
  }

  dispose(): void {
    for (const b of this.badges) b.el.remove();
    this.badges = [];
    this.lineGeometry.dispose();
    this.lineMaterial.dispose();
    this.marksGeometry.dispose();
    this.marksMaterial.dispose();
    this.label.remove();
  }
}
