/**
 * DOM annotations for the sketch: editable dimension labels, constraint badges,
 * the snap marker with its name, and the typed-entry HUD. They sit in a layer
 * over the canvas and are positioned from the camera each frame. No React
 * renders happen here: elements are created when the sketch content changes and
 * only moved afterwards.
 */
import type { OverlayView } from '../../viewport/overlay-stack';
import { projectWorld } from '../../viewport/overlay-stack';
import type { ConstraintBadge, DimensionGraphic } from '../geometry/dimensions';
import { formatValue } from '../geometry/dimensions';
import type { Vec2 } from '../geometry/vec2';
import { planeToWorld, type SketchPlaneFrame } from '../plane/frame';
import type { Id } from '../model/types';
import type { SnapKind, SnapResult } from '../snap/types';
import type { NumericHud } from '../tools/numeric';

export interface AnnotationCallbacks {
  /** Applies an edited dimension. Returns an error message, or null when accepted. */
  onEdit(constraintId: Id, expr: string): string | null;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Marker geometry for each snap kind, drawn in a 16 x 16 box. */
const MARKERS: Partial<Record<SnapKind, string>> = {
  endpoint: '<rect x="4.5" y="4.5" width="7" height="7"/>',
  centre: '<circle cx="8" cy="8" r="4"/>',
  origin: '<circle cx="8" cy="8" r="4"/><path d="M8 2v12M2 8h12"/>',
  intersection: '<path d="M4 4l8 8M12 4l-8 8"/>',
  midpoint: '<path d="M8 4l4.5 8h-9z"/>',
  quadrant: '<path d="M8 3.5l4.5 4.5-4.5 4.5-4.5-4.5z"/>',
  tangent: '<circle cx="8" cy="9" r="4"/><path d="M2 5h12"/>',
  onCurve: '<path d="M3 11c3-6 7-6 10 0"/>',
  alignment: '<path d="M8 2v12M4 5l8 6"/>',
  parallel: '<path d="M3 11l10-6M3 14l10-6"/>',
  perpendicular: '<path d="M4 12h8M8 4v8"/>',
  grid: '<path d="M5 2v12M11 2v12M2 5h12M2 11h12"/>',
  none: '',
};

export class SketchAnnotations {
  readonly root: HTMLDivElement;
  /** The element shown for each dimension: its label, or the input while that dimension is being edited. */
  private readonly labelEls = new Map<Id, { el: HTMLElement; at: Vec2; value: DimensionGraphic }>();
  private readonly badgeEls: { el: HTMLSpanElement; at: Vec2 }[] = [];
  private readonly marker: SVGSVGElement;
  private readonly snapText: HTMLSpanElement;
  private readonly hud: HTMLDivElement;
  private frame: SketchPlaneFrame | null = null;
  /** The dimension being edited. Its input survives content changes, so typed text is never lost. */
  private editing: Id | null = null;
  private snapPlane: Vec2 | null = null;

  constructor(
    container: HTMLElement,
    private readonly callbacks: AnnotationCallbacks,
  ) {
    this.root = document.createElement('div');
    this.root.className = 'sk-annotations';
    this.root.setAttribute('data-testid', 'sketch-annotations');
    container.appendChild(this.root);

    this.marker = document.createElementNS(SVG_NS, 'svg');
    this.marker.setAttribute('class', 'sk-snap-marker');
    this.marker.setAttribute('viewBox', '0 0 16 16');
    this.marker.setAttribute('aria-hidden', 'true');
    this.marker.style.display = 'none';
    this.root.appendChild(this.marker);

    this.snapText = document.createElement('span');
    this.snapText.className = 'sk-snap-label';
    this.snapText.setAttribute('data-testid', 'sketch-snap-label');
    this.snapText.style.display = 'none';
    this.root.appendChild(this.snapText);

    this.hud = document.createElement('div');
    this.hud.className = 'sk-hud';
    this.hud.setAttribute('data-testid', 'sketch-hud');
    this.hud.setAttribute('role', 'status');
    this.hud.style.display = 'none';
    this.root.appendChild(this.hud);
  }

  /** Rebuilds the labels and badges. Called when the sketch or its states change. */
  setContent(frame: SketchPlaneFrame, dimensions: readonly DimensionGraphic[], badges: readonly ConstraintBadge[]): void {
    this.frame = frame;
    const editingId = this.editing;
    const editor = editingId !== null ? this.labelEls.get(editingId)?.el ?? null : null;
    for (const { el } of this.labelEls.values()) if (el !== editor) el.remove();
    this.labelEls.clear();
    for (const b of this.badgeEls) b.el.remove();
    this.badgeEls.length = 0;
    for (const d of dimensions) {
      if (editor && d.constraintId === editingId) {
        // Keep the open input and its typed text. Only its place and value follow the sketch.
        this.labelEls.set(d.constraintId, { el: editor, at: d.label, value: d });
        continue;
      }
      const el = this.makeLabel(d);
      this.root.appendChild(el);
      this.labelEls.set(d.constraintId, { el, at: d.label, value: d });
    }
    if (editingId !== null && !this.labelEls.has(editingId)) {
      // The dimension was removed while it was being edited.
      editor?.remove();
      this.editing = null;
    }
    for (const b of badges) {
      const el = document.createElement('span');
      el.className = 'sk-badge';
      el.dataset.testid = 'sketch-badge';
      el.dataset.constraint = b.constraintId;
      el.title = b.title;
      el.textContent = b.text;
      this.root.appendChild(el);
      this.badgeEls.push({ el, at: b.at });
    }
  }

  private makeLabel(d: DimensionGraphic): HTMLButtonElement {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `sk-dim sk-dim-${d.kind}`;
    el.dataset.testid = 'sketch-dimension';
    el.dataset.constraint = d.constraintId;
    el.dataset.value = d.expr;
    el.title = 'Double-click to edit';
    el.textContent = formatValue(d.kind, d.value, d.expr);
    el.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      this.beginEdit(d.constraintId);
    });
    return el;
  }

  /** Moves every annotation to its projected place for the current camera. */
  place(view: OverlayView): void {
    const frame = this.frame;
    if (!frame) return;
    const to = (p: Vec2) => projectWorld(view, planeToWorld(frame, p));
    for (const { el, at } of this.labelEls.values()) {
      const q = to(at);
      el.style.transform = `translate(${q.x.toFixed(1)}px, ${q.y.toFixed(1)}px)`;
    }
    for (const b of this.badgeEls) {
      const q = to(b.at);
      b.el.style.transform = `translate(${q.x.toFixed(1)}px, ${q.y.toFixed(1)}px)`;
    }
    if (this.snapPlane) {
      const q = to(this.snapPlane);
      this.marker.style.transform = `translate(${(q.x - 8).toFixed(1)}px, ${(q.y - 8).toFixed(1)}px)`;
      // Above and to the right of the snap point. The HUD sits below the cursor, so the two never overlap.
      this.snapText.style.transform = `translate(${(q.x + 12).toFixed(1)}px, ${(q.y - 30).toFixed(1)}px)`;
    }
  }

  /** Shows the snap marker at the snapped point. A free result hides it. */
  setSnap(snap: SnapResult, label: string): void {
    if (snap.kind === 'none') {
      this.snapPlane = null;
      this.marker.style.display = 'none';
      this.snapText.style.display = 'none';
      return;
    }
    const shape = MARKERS[snap.kind] ?? MARKERS.endpoint ?? '';
    this.marker.innerHTML = `<g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">${shape}</g>`;
    this.marker.style.display = 'block';
    this.snapText.textContent = label;
    this.snapText.style.display = label ? 'block' : 'none';
    this.snapPlane = snap.point;
  }

  /** Shows the typed-entry HUD beside the cursor. */
  setHud(hud: NumericHud | null): void {
    if (!hud || hud.fields.length === 0) {
      this.hud.style.display = 'none';
      return;
    }
    this.hud.replaceChildren(
      ...hud.fields.map((f) => {
        const row = document.createElement('span');
        row.className = f.active ? 'sk-hud-field is-active' : 'sk-hud-field';
        const label = document.createElement('span');
        label.className = 'sk-hud-label';
        label.textContent = f.label;
        const value = document.createElement('span');
        value.className = 'sk-hud-value';
        if (f.text !== '') {
          value.textContent = f.text;
        } else if (f.measured !== null) {
          // Live measurement from the pointer, shown greyed until a value is typed.
          value.textContent = f.measured.toFixed(2);
          value.classList.add('is-measured');
        } else {
          value.textContent = '—';
        }
        row.append(label, value);
        if (f.unit) {
          const unit = document.createElement('span');
          unit.className = 'sk-hud-unit';
          unit.textContent = f.unit;
          row.append(unit);
        }
        return row;
      }),
    );
    this.hud.style.display = 'flex';
  }

  /** Places the HUD beside the cursor, given in canvas pixels. */
  setCursor(px: { x: number; y: number } | null): void {
    if (!px) return;
    this.hud.style.transform = `translate(${(px.x + 18).toFixed(1)}px, ${(px.y + 18).toFixed(1)}px)`;
  }

  /** The label for a dimension being edited, if any. */
  get editingConstraint(): Id | null {
    return this.editing;
  }

  /** Opens the label of a dimension for editing. Enter applies it, Escape or blur cancels it. */
  beginEdit(constraintId: Id): void {
    const entry = this.labelEls.get(constraintId);
    if (!entry || this.editing !== null) return;
    this.editing = constraintId;
    const input = document.createElement('input');
    input.className = 'sk-dim-input';
    input.dataset.testid = 'sketch-dimension-input';
    input.value = entry.value.expr;
    input.setAttribute('aria-label', 'Dimension value');
    entry.el.replaceWith(input);
    this.labelEls.set(constraintId, { ...entry, el: input });
    input.focus();
    input.select();
    let done = false;
    const finish = (commit: boolean) => {
      if (done) return;
      const current = this.labelEls.get(constraintId);
      if (!current) return;
      const text = input.value.trim();
      if (commit && text !== '' && text !== current.value.expr) {
        const err = this.callbacks.onEdit(constraintId, text);
        if (err) {
          input.setAttribute('aria-invalid', 'true');
          input.title = err;
          return;
        }
      }
      done = true;
      // The edit may have rebuilt the sketch, so the label is made from the latest entry.
      const latest = this.labelEls.get(constraintId) ?? current;
      const label = this.makeLabel(latest.value);
      input.replaceWith(label);
      this.labelEls.set(constraintId, { ...latest, el: label });
      this.editing = null;
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      }
    });
    input.addEventListener('blur', () => finish(false));
  }

  dispose(): void {
    this.root.remove();
    this.labelEls.clear();
    this.badgeEls.length = 0;
  }
}
