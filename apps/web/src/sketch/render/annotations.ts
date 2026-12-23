/**
 * DOM annotations for the sketch: dimension labels, the dimension value box,
 * constraint badges, the snap marker with its name, and the typed-entry HUD.
 * They sit in a layer over the canvas and are positioned from the camera every
 * frame. No React renders happen here. A label keeps its element while its
 * dimension is unchanged, so an open click or a double-click is not lost to a
 * rebuild.
 *
 * Every dimension label and every editor is centred on its anchor point in the
 * sketch, so a box opened over a label covers that label at any zoom or pan.
 */
import { placeSymbol } from './symbol-layout';
import type { OverlayView } from '../../viewport/overlay-stack';
import { projectWorld } from '../../viewport/overlay-stack';
import type { ConstraintBadge, DimensionGraphic } from '../geometry/dimensions';
import { formatValue } from '../geometry/dimensions';
import { parseDimensionValue } from '../geometry/dimension-value';
import { nameCompletions, scopeNames, type SizeScope } from '@cad/document';
import type { Vec2 } from '../geometry/vec2';
import { planeToWorld, type SketchPlaneFrame } from '../plane/frame';
import type { Id } from '../model/types';
import type { SnapKind, SnapResult } from '../snap/types';
import type { NumericHud } from '../tools/numeric';
import type { ValueBoxView } from '../tools/types';

export interface AnnotationCallbacks {
  /** Applies an edited dimension. Returns an error message, or null when accepted. */
  onEdit(constraintId: Id, expr: string): string | null;
  /** A label was clicked (not double-clicked). */
  onLabelClick(constraintId: Id): void;
  /** P3-03b. A label was dragged by delta (sketch mm). Returns an error message, or null when accepted. */
  onLabelDrag(constraintId: Id, delta: Vec2): string | null;
  /** A label was double-clicked. */
  onLabelDoubleClick(constraintId: Id): void;
  /** A constraint symbol was clicked. */
  onBadgeClick(constraintId: Id, client: { x: number; y: number }): void;
  /** The value box committed. Returns an error message, or null when accepted. */
  onValueCommit(text: string): string | null;
  /** The named values a size may read, for the label editor and its suggestions. */
  sizeScope(): SizeScope;
  /** The value box was dismissed (Escape, or focus left it). */
  onValueCancel(): void;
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
  continuation: '<path d="M2 12L10 6"/><path d="M7 4.5L11 6l-1.5 4"/>',
  perpendicular: '<path d="M4 12h8M8 4v8"/>',
  grid: '<path d="M5 2v12M11 2v12M2 5h12M2 11h12"/>',
  none: '',
};

/** What a dimension measures, in words, for the label's accessible name. */
const KIND_NAMES: Record<DimensionGraphic['kind'], string> = {
  linear: 'Distance',
  horizontal: 'Horizontal distance',
  vertical: 'Vertical distance',
  angle: 'Angle',
  radius: 'Radius',
  diameter: 'Diameter',
};

/** A symbol's element and its anchor in the sketch plane. */
interface BadgeEntry {
  readonly el: HTMLButtonElement;
  readonly at: Vec2;
  readonly id: Id;
  readonly refs: readonly Id[];
  size: { w: number; h: number } | null;
}


interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}



interface LabelEntry {
  el: HTMLElement;
  /** Anchor in sketch-plane mm. The label is centred on it. */
  at: Vec2;
  value: DimensionGraphic;
  /** True while this entry's element is the open editor rather than a label. */
  editing: boolean;
  /** Measured size in pixels, read once the element is in the DOM. */
  size: { w: number; h: number } | null;
}

/** The open editor: a label being edited, or the value box of a placed dimension. */
interface Editor {
  readonly kind: 'label' | 'value';
  /** Constraint id, for a label. */
  readonly id: Id | null;
  /** Anchor, for a value box. */
  readonly at: Vec2 | null;
  readonly wrap: HTMLDivElement;
  readonly input: HTMLInputElement;
  readonly error: HTMLDivElement;
  readonly unit: HTMLSpanElement;
  /** The names the editor suggests while a name is typed. */
  readonly list: HTMLUListElement;
  names: readonly string[];
  /** The suggestions now listed, and the one the user chose with the arrow keys or the mouse (-1 for none). */
  suggest: readonly string[];
  choice: number;
  /** Set once the editor has been settled, so removing it does not report a cancel. */
  settled: boolean;
  /**
   * False until the box has had focus on a later frame. The press that opened a
   * value box is followed by the browser moving focus off the canvas, which must
   * not count as the user leaving the box.
   */
  armed: boolean;
  size: { w: number; h: number } | null;
  /** For a value box: the placement it shows, so an unchanged box is not rebuilt. */
  valueId: number | null;
}

/** Pixels a label must move before a press becomes a drag rather than a click. */
const LABEL_DRAG_SLOP = 3;

export class SketchAnnotations {
  readonly root: HTMLDivElement;
  private readonly labelEls = new Map<Id, LabelEntry>();
  private readonly badgeEls: BadgeEntry[] = [];
  private symbolsShown = true;
  private readonly marker: SVGSVGElement;
  private readonly snapText: HTMLSpanElement;
  private readonly hud: HTMLDivElement;
  private frame: SketchPlaneFrame | null = null;
  private lastView: OverlayView | null = null;
  /** The label drag in progress (P3-03b): its press, where it started, and the move so far, in sketch mm. */
  private drag: { id: Id; pointer: number; start: Vec2; base: Vec2; delta: Vec2; moved: boolean } | null = null;
  /** Set when a drag has just ended, so the click that follows its release is not taken as a click. */
  private dragEnded = false;
  private editor: Editor | null = null;
  private selection = new Set<Id>();
  private emphasis = new Set<Id>();
  private snapPlane: Vec2 | null = null;
  private editorSeq = 0;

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

  /**
   * Updates the labels and badges. A label whose dimension is unchanged keeps its
   * element, so clicks on it and an open edit of it are not lost.
   */
  setContent(frame: SketchPlaneFrame, dimensions: readonly DimensionGraphic[], badges: readonly ConstraintBadge[], points: readonly Vec2[] = []): void {
    this.frame = frame;
    this.points = points;
    const kept = new Set<Id>();
    for (const d of dimensions) {
      const prev = this.labelEls.get(d.constraintId);
      if (prev && (prev.editing || sameLabel(prev.value, d))) {
        prev.at = d.label;
        prev.value = d;
        kept.add(d.constraintId);
        continue;
      }
      if (prev) prev.el.remove();
      const el = this.makeLabel(d);
      this.root.appendChild(el);
      this.labelEls.set(d.constraintId, { el, at: d.label, value: d, editing: false, size: null });
      kept.add(d.constraintId);
    }
    for (const [id, entry] of [...this.labelEls]) {
      if (kept.has(id)) continue;
      if (entry.editing) this.closeLabelEditor();
      else entry.el.remove();
      this.labelEls.delete(id);
    }
    for (const b of this.badgeEls) b.el.remove();
    this.badgeEls.length = 0;
    for (const b of badges) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'sk-badge';
      el.dataset.testid = 'sketch-badge';
      el.dataset.constraint = b.constraintId;
      el.title = b.title;
      el.setAttribute('aria-label', `${b.title} constraint`);
      el.textContent = b.text;
      const id = b.constraintId;
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        // The controller decides between the geometry under the pointer and this symbol.
        this.callbacks.onBadgeClick(id, { x: e.clientX, y: e.clientY });
      });
      this.root.appendChild(el);
      this.badgeEls.push({ el, at: b.at, id, refs: b.refs, size: null });
    }
    this.selection = new Set([...this.selection].filter((id) => this.labelEls.has(id) || this.badgeEls.some((b) => b.id === id)));
    this.paintSelection();
  }

  /**
   * While a tool is armed, symbols take no clicks: a click on a symbol places a point,
   * as a click anywhere else on the sketch does. They are clickable in select mode.
   */
  setToolActive(active: boolean): void {
    this.root.classList.toggle('sk-tool-active', active);
  }

  /** Shows or hides every constraint symbol. Hidden symbols take no clicks and no room. */
  setSymbolsShown(shown: boolean): void {
    this.symbolsShown = shown;
    this.root.classList.toggle('sk-symbols-hidden', !shown);
  }

  get symbolsVisible(): boolean {
    return this.symbolsShown;
  }

  /** The hovered and selected sketch items. Their symbols are shown at full size, even where space is short. */
  setEmphasis(ids: readonly Id[]): void {
    this.emphasis = new Set(ids);
  }

  /** Marks the labels of the selected dimensions. */
  setSelection(ids: readonly Id[]): void {
    this.selection = new Set(ids.filter((id) => this.labelEls.has(id) || this.badgeEls.some((b) => b.id === id)));
    this.paintSelection();
  }

  private paintSelection(): void {
    for (const [id, entry] of this.labelEls) {
      if (entry.editing) continue;
      const on = this.selection.has(id);
      entry.el.classList.toggle('is-selected', on);
      entry.el.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    for (const b of this.badgeEls) {
      const on = this.selection.has(b.id);
      b.el.classList.toggle('is-selected', on);
      b.el.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  private readonly onDragMove = (e: PointerEvent): void => {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointer) return;
    const px = { x: e.clientX - d.start.x, y: e.clientY - d.start.y };
    if (!d.moved && Math.hypot(px.x, px.y) < LABEL_DRAG_SLOP) return;
    d.moved = true;
    d.delta = this.pixelsToPlane(d.base, px);
    const entry = this.labelEls.get(d.id);
    if (!entry) return;
    entry.at = { x: d.base.x + d.delta.x, y: d.base.y + d.delta.y };
    if (this.lastView) this.place(this.lastView);
  };

  private readonly onDragEnd = (e: PointerEvent): void => {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointer) return;
    window.removeEventListener('pointermove', this.onDragMove);
    window.removeEventListener('pointerup', this.onDragEnd);
    window.removeEventListener('pointercancel', this.onDragEnd);
    this.drag = null;
    if (!d.moved) return;
    const entry = this.labelEls.get(d.id);
    // A cancelled drag, or one the document refuses, puts the label back where it was.
    const error = e.type === 'pointerup' ? this.callbacks.onLabelDrag(d.id, d.delta) : 'cancelled';
    if (error && entry) {
      entry.at = d.base;
      if (this.lastView) this.place(this.lastView);
    }
    this.dragEnded = true;
  };

  private onLabelPointerDown(id: Id, e: PointerEvent): void {
    const entry = this.labelEls.get(id);
    if (e.button !== 0 || !entry || entry.editing) return;
    e.stopPropagation();
    this.dragEnded = false;
    this.drag = { id, pointer: e.pointerId, start: { x: e.clientX, y: e.clientY }, base: entry.at, delta: { x: 0, y: 0 }, moved: false };
    window.addEventListener('pointermove', this.onDragMove);
    window.addEventListener('pointerup', this.onDragEnd);
    window.addEventListener('pointercancel', this.onDragEnd);
  }

  /** A pixel move on screen, as the move on the sketch plane in millimetres, at the place the label is. */
  private pixelsToPlane(at: Vec2, px: Vec2): Vec2 {
    const frame = this.frame;
    const view = this.lastView;
    if (!frame || !view) return { x: 0, y: 0 };
    const to = (p: Vec2) => projectWorld(view, planeToWorld(frame, p));
    const o = to(at);
    const ux = to({ x: at.x + 1, y: at.y });
    const uy = to({ x: at.x, y: at.y + 1 });
    const ex = { x: ux.x - o.x, y: ux.y - o.y };
    const ey = { x: uy.x - o.x, y: uy.y - o.y };
    // Solve px = a * ex + b * ey for the millimetre move (a, b). The mapping is linear near a label.
    const det = ex.x * ey.y - ey.x * ex.y;
    if (Math.abs(det) < 1e-12) return { x: 0, y: 0 };
    return { x: (px.x * ey.y - ey.x * px.y) / det, y: (ex.x * px.y - px.x * ex.y) / det };
  }

  private makeLabel(d: DimensionGraphic): HTMLButtonElement {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `sk-dim sk-dim-${d.kind}`;
    el.dataset.testid = 'sketch-dimension';
    el.dataset.constraint = d.constraintId;
    el.dataset.value = d.expr;
    el.textContent = formatValue(d.kind, d.value, d.expr, d.named);
    el.setAttribute('aria-label', accessibleName(d));
    el.title = 'Double-click, or press Enter, to edit';
    const id = d.constraintId;
    el.addEventListener('pointerdown', (e) => this.onLabelPointerDown(id, e));
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      // The click that ends a drag is not a click on the label.
      if (this.dragEnded) {
        this.dragEnded = false;
        return;
      }
      this.callbacks.onLabelClick(id);
    });
    el.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      this.callbacks.onLabelDoubleClick(id);
    });
    return el;
  }

  /** The points of the sketch, on the plane. Symbols keep off them where there is room. */
  private points: readonly Vec2[] = [];

  /** Moves every annotation to its projected place for the current camera. */
  place(view: OverlayView): void {
    this.lastView = view;
    const frame = this.frame;
    if (!frame) return;
    const to = (p: Vec2) => projectWorld(view, planeToWorld(frame, p));
    const labelRects: Rect[] = [];
    for (const entry of this.labelEls.values()) {
      if (entry.editing) continue;
      const q = to(entry.at);
      if (!entry.size) entry.size = { w: entry.el.offsetWidth, h: entry.el.offsetHeight };
      entry.el.style.transform = `translate(${(q.x - entry.size.w / 2).toFixed(1)}px, ${(q.y - entry.size.h / 2).toFixed(1)}px)`;
      labelRects.push({ x: q.x - entry.size.w / 2, y: q.y - entry.size.h / 2, w: entry.size.w, h: entry.size.h });
    }
    this.placeBadges(to, labelRects);
    this.placeEditor(to);
    if (this.snapPlane) {
      const q = to(this.snapPlane);
      this.marker.style.transform = `translate(${(q.x - 8).toFixed(1)}px, ${(q.y - 8).toFixed(1)}px)`;
      // Above and to the right of the snap point. The HUD sits below the cursor, so the two never overlap.
      this.snapText.style.transform = `translate(${(q.x + 12).toFixed(1)}px, ${(q.y - 30).toFixed(1)}px)`;
    }
  }

  /**
   * Places the constraint symbols. Each takes the first offset from its anchor that
   * does not cover a dimension label or an earlier symbol. Hidden symbols are skipped.
   */
  private placeBadges(to: (p: Vec2) => Vec2, labelRects: readonly Rect[]): void {
    const taken: Rect[] = [...labelRects];
    // A symbol on a point would take the press that should drag the point.
    const grips = this.points.map(to).map((q) => ({ x: q.x - 5, y: q.y - 5, w: 10, h: 10 }));
    // Lit symbols (their geometry hovered or selected) are placed first, so they keep their room.
    const lit = (b: BadgeEntry) => b.refs.some((r) => this.emphasis.has(r)) || this.selection.has(b.id);
    const order = [...this.badgeEls.filter(lit), ...this.badgeEls.filter((b) => !lit(b))];
    for (const b of order) {
      b.el.classList.remove('sk-badge-dot', 'sk-badge-off');
      if (!this.symbolsShown) continue;
      if (!b.size) b.size = { w: b.el.offsetWidth || 18, h: b.el.offsetHeight || 18 };
      const beside = placeSymbol(to(b.at), b.size, [...taken, ...grips], false);
      const placement = beside.kind === 'chip' || !lit(b) ? beside : placeSymbol(to(b.at), b.size, taken, true);
      if (placement.kind === 'hidden') {
        b.el.classList.add('sk-badge-off');
        continue;
      }
      if (placement.kind === 'dot') b.el.classList.add('sk-badge-dot');
      const r = placement.rect;
      taken.push(r);
      b.el.style.transform = `translate(${r.x.toFixed(1)}px, ${r.y.toFixed(1)}px)`;
    }
  }
  /** Centres the open editor on its anchor, kept inside the sketch area. */
  private placeEditor(to: (p: Vec2) => Vec2): void {
    const ed = this.editor;
    if (!ed) return;
    const anchor = ed.kind === 'label' ? (ed.id !== null ? this.labelEls.get(ed.id)?.at ?? null : null) : ed.at;
    if (!anchor) return;
    if (!ed.size) ed.size = { w: ed.wrap.offsetWidth, h: ed.wrap.offsetHeight };
    const q = to(anchor);
    const { w, h } = ed.size;
    let x = q.x - w / 2;
    let y = q.y - h / 2;
    const maxX = this.root.clientWidth - w - 4;
    const maxY = this.root.clientHeight - h - 4;
    if (this.root.clientWidth > 0) x = Math.min(Math.max(4, x), Math.max(4, maxX));
    if (this.root.clientHeight > 0) y = Math.min(Math.max(4, y), Math.max(4, maxY));
    ed.wrap.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  }

  /** Shows the snap marker at the snapped point. A free result hides it. */
  setSnap(snap: SnapResult, label: string, relations = ''): void {
    // While a value box is open the placement is fixed, so the snap marker would only clutter it.
    if (snap.kind === 'none' || this.editor?.kind === 'value') {
      this.snapPlane = null;
      this.marker.style.display = 'none';
      this.snapText.style.display = 'none';
      return;
    }
    const shape = MARKERS[snap.kind] ?? MARKERS.endpoint ?? '';
    this.marker.innerHTML = `<g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">${shape}</g>`;
    this.marker.style.display = 'block';
    // The snap's name, then what it adds: "Endpoint: Coincident".
    this.snapText.textContent = relations ? `${label}: ${relations}` : label;
    this.snapText.style.display = label || relations ? 'block' : 'none';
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
    // Beside the cursor, kept inside the sketch area: a wide HUD (four fields) moves left or up near the far edges.
    const w = this.hud.offsetWidth;
    const h = this.hud.offsetHeight;
    let x = px.x + 18;
    let y = px.y + 18;
    if (this.root.clientWidth > 0 && w > 0) x = Math.min(x, Math.max(4, this.root.clientWidth - w - 4));
    if (this.root.clientHeight > 0 && h > 0) y = Math.min(y, Math.max(4, this.root.clientHeight - h - 4));
    this.hud.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  }

  /** Whether a dimension label is shown for this constraint. */
  hasLabel(constraintId: Id): boolean {
    return this.labelEls.has(constraintId);
  }

  /** The constraint whose label is being edited, if any. */
  get editingConstraint(): Id | null {
    return this.editor?.kind === 'label' ? this.editor.id : null;
  }

  /** Shows the value box of a placed dimension, or removes it when `box` is null. */
  setValueBox(box: ValueBoxView | null): void {
    const ed = this.editor;
    if (!box) {
      if (ed?.kind === 'value') this.closeEditor();
      return;
    }
    if (ed?.kind === 'value' && ed.valueId === box.id) {
      this.setEditorError(ed, box.error);
      if (ed.unit.textContent !== unitText(box.unit)) ed.unit.textContent = unitText(box.unit);
      ed.names = box.names ?? [];
      return;
    }
    if (ed) this.closeEditor();
    const editor = this.openEditor({
      kind: 'value',
      id: null,
      at: box.at,
      text: box.text,
      unit: box.unit,
      label: `${box.what} value`,
      names: box.names ?? [],
    });
    editor.valueId = box.id;
    this.setEditorError(editor, box.error);
    this.refocus(editor);
    this.placeNow();
  }

  /** Opens the label of a dimension for editing. Enter applies it, Escape or blur cancels it. */
  beginEdit(constraintId: Id): void {
    const entry = this.labelEls.get(constraintId);
    if (!entry || this.editor) return;
    const d = entry.value;
    const unit: 'mm' | 'deg' = d.kind === 'angle' ? 'deg' : 'mm';
    const names = scopeNames(this.callbacks.sizeScope());
    const editor = this.openEditor({ kind: 'label', id: constraintId, at: null, text: d.expr, unit, label: `${KIND_NAMES[d.kind]} value`, names });
    entry.editing = true;
    entry.el.replaceWith(editor.wrap);
    entry.el = editor.wrap;
    entry.size = null;
    this.refocus(editor);
    this.placeNow();
  }

  /** Builds an editor element and puts it in the sketch layer. It is not yet tied to a label. */
  private openEditor(spec: { kind: 'label' | 'value'; id: Id | null; at: Vec2 | null; text: string; unit: 'mm' | 'deg'; label: string; names: readonly string[] }): Editor {
    const wrap = document.createElement('div');
    wrap.className = 'sk-dim-editor';
    wrap.dataset.testid = 'sketch-dimension-editor';
    const input = document.createElement('input');
    input.className = 'sk-dim-input';
    input.dataset.testid = 'sketch-dimension-input';
    input.type = 'text';
    input.value = spec.text;
    input.setAttribute('aria-label', spec.label);
    input.autocomplete = 'off';
    input.spellcheck = false;
    const errorId = `sk-dim-error-${++this.editorSeq}`;
    const unit = document.createElement('span');
    unit.className = 'sk-dim-unit';
    unit.textContent = unitText(spec.unit);
    const error = document.createElement('div');
    error.className = 'sk-dim-error';
    error.id = errorId;
    error.dataset.testid = 'sketch-dimension-error';
    error.setAttribute('role', 'alert');
    error.hidden = true;
    input.setAttribute('aria-describedby', errorId);
    // The names the box suggests while a name is typed. Mouse and arrow keys choose one; Enter with none chosen commits the text.
    const list = document.createElement('ul');
    list.className = 'sk-dim-suggest';
    list.dataset.testid = 'sketch-name-suggestions';
    list.setAttribute('role', 'listbox');
    list.id = `${errorId}-names`;
    list.hidden = true;
    input.setAttribute('aria-controls', list.id);
    input.setAttribute('aria-expanded', 'false');
    wrap.append(input, unit, error, list);
    this.root.appendChild(wrap);
    const editor: Editor = { kind: spec.kind, id: spec.id, at: spec.at, wrap, input, error, unit, list, names: spec.names, suggest: [], choice: -1, settled: false, armed: false, size: null, valueId: null };
    this.editor = editor;
    if (spec.kind === 'value') {
      // Measured now, so the box can be centred on its anchor before the next frame.
      editor.size = { w: wrap.offsetWidth, h: wrap.offsetHeight };
    }
    input.addEventListener('keydown', (e) => this.onEditorKey(editor, e));
    input.addEventListener('blur', (e) => this.onEditorBlur(editor, e as FocusEvent));
    input.addEventListener('input', () => {
      this.setEditorError(editor, null);
      this.updateSuggestions(editor);
    });
    return editor;
  }

  private onEditorKey(editor: Editor, e: KeyboardEvent): void {
    const open = editor.suggest.length > 0;
    if (open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      e.stopPropagation();
      const n = editor.suggest.length;
      editor.choice = e.key === 'ArrowDown' ? (editor.choice + 1) % n : (editor.choice - 1 + n) % n;
      this.paintSuggestions(editor);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      // A suggestion the user chose completes the name first; the next Enter commits. With none chosen, Enter commits.
      if (open && editor.choice >= 0) {
        this.acceptSuggestion(editor, editor.choice);
      } else {
        // Committing closes the list, so a refused value leaves only its message, and one Escape cancels the box.
        this.hideSuggestions(editor);
        this.commitEditor(editor);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      // The first Escape closes the suggestions; the next one cancels the box.
      if (open) this.hideSuggestions(editor);
      else this.cancelEditor(editor);
    }
  }

  /** Lists the names that match the word typed before the caret. */
  private updateSuggestions(editor: Editor): void {
    const caret = editor.input.selectionStart ?? editor.input.value.length;
    const { matches } = nameCompletions(editor.input.value.slice(0, caret), editor.names);
    editor.suggest = matches;
    editor.choice = -1;
    this.paintSuggestions(editor);
  }

  private hideSuggestions(editor: Editor): void {
    editor.suggest = [];
    editor.choice = -1;
    this.paintSuggestions(editor);
  }

  private paintSuggestions(editor: Editor): void {
    const items = editor.suggest.map((name, i) => {
      const li = document.createElement('li');
      li.className = 'sk-dim-suggest-item';
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === editor.choice));
      if (i === editor.choice) li.classList.add('is-chosen');
      li.textContent = name;
      // The mouse press keeps focus in the box; the name is completed in place.
      li.addEventListener('mousedown', (e) => {
        e.preventDefault();
        this.acceptSuggestion(editor, i);
      });
      return li;
    });
    editor.list.replaceChildren(...items);
    editor.list.hidden = items.length === 0;
    editor.input.setAttribute('aria-expanded', String(items.length > 0));
    this.fitSuggestions(editor);
  }

  /** Keeps the shown list inside the sketch area: above the box when it would run off the bottom, aligned right when it would run off the right. */
  private fitSuggestions(editor: Editor): void {
    const list = editor.list;
    list.classList.remove('is-above', 'is-right');
    if (list.hidden) return;
    const root = this.root.getBoundingClientRect();
    if (root.width === 0 || root.height === 0) return;
    if (list.getBoundingClientRect().bottom > root.bottom - 4) list.classList.add('is-above');
    if (list.getBoundingClientRect().right > root.right - 4) list.classList.add('is-right');
  }

  /** Completes the word before the caret with the chosen name. The box stays open; Enter commits it. */
  private acceptSuggestion(editor: Editor, i: number): void {
    const name = editor.suggest[i];
    if (name === undefined) return;
    const input = editor.input;
    const caret = input.selectionStart ?? input.value.length;
    const before = input.value.slice(0, caret);
    const after = input.value.slice(caret);
    const word = /[A-Za-z_][A-Za-z0-9_]*$/.exec(before)?.[0] ?? '';
    const next = before.slice(0, before.length - word.length) + name;
    input.value = next + after;
    input.setSelectionRange(next.length, next.length);
    this.hideSuggestions(editor);
    this.setEditorError(editor, null);
    input.focus();
  }

  private onEditorBlur(editor: Editor, e: FocusEvent): void {
    if (editor.settled || this.editor !== editor) return;
    if (editor.kind === 'value') {
      // A placed size is never cancelled by focus moving. Focus that goes nowhere (no new target, the page still
      // active) comes back to the box. Focus the user moved on purpose, to another control, stays where it went: the
      // box stays open with its text. Escape, the tool's change, Finish and Cancel remove it (setValueBox(null)).
      const to = e.relatedTarget as Element | null;
      const nowhere = to === null || to === document.body || to === document.documentElement;
      if (nowhere && document.hasFocus()) editor.input.focus();
      return;
    }
    // Focus that moves away during the opening press is given back on the next frame, not treated as a cancel.
    if (!editor.armed) return;
    this.cancelEditor(editor);
  }

  /** True while a placed size waits for its value: keys that reach no box belong to it. */
  hasPendingValue(): boolean {
    return this.editor?.kind === 'value' && !this.editor.settled;
  }

  /** Types a character into the pending value box, replacing the selection, as if the box had the key. */
  typeIntoValue(ch: string): void {
    const ed = this.editor;
    if (!ed || ed.kind !== 'value') return;
    const input = ed.input;
    input.focus();
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    input.setRangeText(ch, start, end, 'end');
    input.dispatchEvent(new Event('input'));
  }

  /** Enter for the pending value box, when focus is not in it. */
  submitPendingValue(): void {
    const ed = this.editor;
    if (ed?.kind === 'value' && !ed.settled) this.commitEditor(ed);
  }

  private commitEditor(editor: Editor): void {
    if (editor.settled) return;
    const text = editor.input.value.trim();
    if (editor.kind === 'value') {
      const err = this.callbacks.onValueCommit(text);
      if (err !== null) {
        this.setEditorError(editor, err);
        return;
      }
      // Accepted: the tool has dropped the placement, so the box closes on the next refresh.
      this.closeEditor();
      return;
    }
    const id = editor.id!;
    const entry = this.labelEls.get(id);
    if (!entry) {
      this.closeEditor();
      return;
    }
    if (text === entry.value.expr) {
      this.closeLabelEditor();
      return;
    }
    // The same check and words as the value box: an empty or invalid value is refused, the box stays open.
    const parsed = parseDimensionValue(text, entry.value.kind === 'angle' ? 'deg' : 'mm', this.callbacks.sizeScope());
    if (!parsed.ok) {
      this.setEditorError(editor, parsed.error);
      return;
    }
    const err = this.callbacks.onEdit(id, text);
    if (err) {
      this.setEditorError(editor, err);
      return;
    }
    this.closeLabelEditor();
  }

  private cancelEditor(editor: Editor): void {
    if (editor.settled) return;
    if (editor.kind === 'value') {
      this.closeEditor();
      this.callbacks.onValueCancel();
      return;
    }
    this.closeLabelEditor();
  }

  /** Shows a refusal next to the box, in words, and marks the field invalid. An empty error clears it. */
  private setEditorError(editor: Editor, message: string | null): void {
    if (!message) {
      editor.error.hidden = true;
      editor.error.textContent = '';
      editor.input.removeAttribute('aria-invalid');
      return;
    }
    editor.error.hidden = false;
    editor.error.textContent = message;
    editor.input.setAttribute('aria-invalid', 'true');
  }

  /** Puts the caret in the box. Focus is also asked for on the next frame, after the pointer events that opened it. */
  private refocus(editor: Editor): void {
    const focus = () => {
      if (this.editor !== editor || editor.settled) return;
      editor.input.focus();
      editor.input.select();
    };
    focus();
    requestAnimationFrame(() => {
      if (this.editor !== editor || editor.settled) return;
      editor.armed = true;
      // Only when focus went nowhere: a Tab the user pressed before this frame keeps the focus where it went.
      const active = document.activeElement;
      if (active === null || active === document.body || active === document.documentElement) focus();
    });
  }

  /** Removes a label editor and puts the label back. */
  private closeLabelEditor(): void {
    const ed = this.editor;
    if (!ed || ed.kind !== 'label') return;
    ed.settled = true;
    const id = ed.id!;
    const entry = this.labelEls.get(id);
    this.editor = null;
    if (!entry) {
      ed.wrap.remove();
      return;
    }
    const label = this.makeLabel(entry.value);
    ed.wrap.replaceWith(label);
    entry.el = label;
    entry.editing = false;
    entry.size = null;
    this.paintSelection();
    this.placeNow();
  }

  /** Removes the value box. A label editor is closed through closeLabelEditor, so its label comes back. */
  private closeEditor(): void {
    const ed = this.editor;
    if (!ed) return;
    if (ed.kind === 'label') {
      this.closeLabelEditor();
      return;
    }
    ed.settled = true;
    ed.wrap.remove();
    this.editor = null;
  }

  /** Positions annotations straight away, for changes made outside a camera frame, such as opening an editor. */
  private placeNow(): void {
    if (this.lastView) this.place(this.lastView);
  }

  dispose(): void {
    if (this.editor) this.editor.settled = true;
    this.editor = null;
    this.root.remove();
    this.labelEls.clear();
    this.badgeEls.length = 0;
  }
}

/** Whether two dimension graphics show the same label, so the element can be kept. */
function sameLabel(a: DimensionGraphic, b: DimensionGraphic): boolean {
  return a.kind === b.kind && a.expr === b.expr && a.value === b.value && a.unit === b.unit && a.named === b.named;
}

function unitText(unit: 'mm' | 'deg'): string {
  return unit === 'deg' ? '°' : 'mm';
}

/** "Horizontal distance 60 mm": what is measured, and its value. */
function accessibleName(d: DimensionGraphic): string {
  const what = KIND_NAMES[d.kind];
  if (d.value === null) return `${what} ${d.expr}`;
  const v = Number(d.value.toFixed(3)).toString();
  const shown = d.unit === 'deg' ? `${what} ${v} degrees` : `${what} ${v} mm`;
  return d.named ? `${shown}, from ${d.expr}` : shown;
}
