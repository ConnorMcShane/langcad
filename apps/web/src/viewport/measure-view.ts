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
  private segment: readonly [Vec3, Vec3] | null = null;
  private mid: Vec3 | null = null;

  constructor(container: HTMLElement) {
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

  update(view: OverlayView): void {
    if (!this.segment || !this.mid) return;
    const p = new Vector3(...this.mid).project(view.camera);
    const x = ((p.x + 1) / 2) * view.width;
    const y = ((1 - p.y) / 2) * view.height;
    this.label.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -50%)`;
  }

  dispose(): void {
    this.lineGeometry.dispose();
    this.lineMaterial.dispose();
    this.marksGeometry.dispose();
    this.marksMaterial.dispose();
    this.label.remove();
  }
}
