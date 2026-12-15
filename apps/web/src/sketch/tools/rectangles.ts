/**
 * Corner and centre rectangle tools. A rectangle is four lines with their own
 * end points, joined by four coincident constraints, with horizontal and
 * vertical constraints on the sides. Typed width and height become horizontal
 * and vertical distance constraints.
 */
import type { Vec2 } from '../geometry/vec2';
import { curvesOfRect } from '../geometry/rect';
import { freeSnap } from '../snap/engine';
import type { Anchor, SnapResult } from '../snap/types';
import { BaseTool } from './base';
import { BatchBuilder, lengthExpr } from './builder';
import type { NumericFieldSpec } from './numeric';
import { MIN_LENGTH } from './tolerances';
import { EMPTY_PREVIEW, type PointerSample, type SketchPreview, type ToolContext, type ToolResult } from './types';

const XY: readonly NumericFieldSpec[] = [
  { label: 'X', unit: 'mm' },
  { label: 'Y', unit: 'mm' },
];
const WH: readonly NumericFieldSpec[] = [
  { label: 'Width', unit: 'mm' },
  { label: 'Height', unit: 'mm' },
];

export interface TypedSize {
  readonly width: number | null;
  readonly height: number | null;
}

/**
 * Adds an axis-aligned rectangle between opposite corners a and c. Typed sizes
 * are recorded as dimensions. Returns false when the rectangle has no area.
 */
export function addRectangle(
  b: BatchBuilder,
  a: Vec2,
  c: Vec2,
  snapA: SnapResult,
  snapC: SnapResult,
  typed: TypedSize,
): boolean {
  if (Math.abs(c.x - a.x) < MIN_LENGTH || Math.abs(c.y - a.y) < MIN_LENGTH) return false;
  const [p1, p2, p3, p4] = curvesOfRect(a, c);
  // Corner a starts side 1 and closes side 4. Corner c ends side 2 and starts side 3.
  const s1 = b.point(p1, snapA);
  const e1 = b.point(p2);
  const s2 = b.point(p2);
  const e2 = b.point(p3, snapC);
  const s3 = b.point(p3);
  const e3 = b.point(p4);
  const s4 = b.point(p4);
  const e4 = b.point(p1);
  const l1 = b.line(s1, e1);
  const l2 = b.line(s2, e2);
  const l3 = b.line(s3, e3);
  const l4 = b.line(s4, e4);
  b.constrain({ kind: 'coincident', a: { entity: e1, point: 'self' }, b: { entity: s2, point: 'self' } });
  b.constrain({ kind: 'coincident', a: { entity: e2, point: 'self' }, b: { entity: s3, point: 'self' } });
  b.constrain({ kind: 'coincident', a: { entity: e3, point: 'self' }, b: { entity: s4, point: 'self' } });
  b.constrain({ kind: 'coincident', a: { entity: e4, point: 'self' }, b: { entity: s1, point: 'self' } });
  b.constrain({ kind: 'horizontal', line: l1 });
  b.constrain({ kind: 'vertical', line: l2 });
  b.constrain({ kind: 'horizontal', line: l3 });
  b.constrain({ kind: 'vertical', line: l4 });
  // A distance runs from the point further along the negative axis to the one further along the positive axis,
  // so the stored value is always positive, whichever way the rectangle was drawn.
  const [wa, wb] = p2.x >= p1.x ? [s1, e1] : [e1, s1];
  const [ha, hb] = p3.y >= p2.y ? [s2, e2] : [e2, s2];
  if (typed.width !== null) {
    b.constrain({
      kind: 'horizontalDistance',
      a: { entity: wa, point: 'self' },
      b: { entity: wb, point: 'self' },
      value: lengthExpr(Math.abs(typed.width)),
    });
  }
  if (typed.height !== null) {
    b.constrain({
      kind: 'verticalDistance',
      a: { entity: ha, point: 'self' },
      b: { entity: hb, point: 'self' },
      value: lengthExpr(Math.abs(typed.height)),
    });
  }
  b.deferImplied(snapC);
  b.deferImplied(snapA);
  return true;
}

function signOr(v: number): number {
  return v < 0 ? -1 : 1;
}

/** Corner rectangle: the first corner, then the opposite corner. */
export class CornerRectangleTool extends BaseTool {
  private first: { p: Vec2; snap: SnapResult } | null = null;

  constructor(ctx: ToolContext) {
    super('rectangleCorner', ctx);
  }

  protected fieldsFor(): readonly NumericFieldSpec[] {
    return this.first ? WH : XY;
  }

  protected press(sample: PointerSample): ToolResult {
    if (!this.first) {
      this.first = { p: sample.point, snap: sample.snap };
      this.numeric.clear();
      return {};
    }
    return this.complete(sample.point, sample.snap);
  }

  protected override enter(): ToolResult {
    if (!this.numeric.hasInput()) return {};
    if (this.anyTypedInvalid()) return { error: 'Type a number for each value.' };
    if (!this.first) {
      const at = { x: this.typedOr(0, this.pointer?.point.x ?? 0), y: this.typedOr(1, this.pointer?.point.y ?? 0) };
      this.first = { p: at, snap: freeSnap(at) };
      this.numeric.clear();
      return {};
    }
    const ref = this.first.p;
    const cur = this.pointer?.point ?? ref;
    const w = this.numeric.value(0);
    const h = this.numeric.value(1);
    const corner = {
      x: ref.x + (w !== null ? signOr(cur.x - ref.x) * Math.abs(w) : cur.x - ref.x),
      y: ref.y + (h !== null ? signOr(cur.y - ref.y) * Math.abs(h) : cur.y - ref.y),
    };
    return this.complete(corner, freeSnap(corner));
  }

  private complete(corner: Vec2, snap: SnapResult): ToolResult {
    const first = this.first;
    if (!first) return {};
    const typed = { width: this.numeric.value(0), height: this.numeric.value(1) };
    const b = new BatchBuilder(this.ctx.ids);
    if (!addRectangle(b, first.p, corner, first.snap, snap, typed)) {
      return { error: 'A rectangle needs a width and a height. Move the pointer further away.' };
    }
    this.first = null;
    this.numeric.clear();
    return { commit: { kind: 'add', batch: b.build() } };
  }

  protected stepBack(): ToolResult {
    if (this.first) {
      this.first = null;
      this.numeric.clear();
      return {};
    }
    return this.cancel();
  }

  protected override measured(): readonly (number | null)[] {
    if (!this.first) return this.pointer ? [this.pointer.point.x, this.pointer.point.y] : [];
    const c = this.pointer?.point ?? this.first.p;
    return [Math.abs(c.x - this.first.p.x), Math.abs(c.y - this.first.p.y)];
  }

  preview(): SketchPreview {
    if (!this.first) return EMPTY_PREVIEW;
    const cur = this.pointer?.point ?? this.first.p;
    const w = this.numeric.value(0);
    const h = this.numeric.value(1);
    const corner = {
      x: this.first.p.x + (w !== null ? signOr(cur.x - this.first.p.x) * Math.abs(w) : cur.x - this.first.p.x),
      y: this.first.p.y + (h !== null ? signOr(cur.y - this.first.p.y) * Math.abs(h) : cur.y - this.first.p.y),
    };
    return rectanglePreview(this.first.p, corner, this.pointer?.snap.guide);
  }

  anchors(): readonly Anchor[] {
    return this.first ? [{ p: this.first.p, ref: null }] : [];
  }

  hint(): string {
    return this.first
      ? 'Click the opposite corner. Type Width, Tab, Height and Enter for exact size. Esc steps back.'
      : 'Click the first corner. Type X, Tab, Y and Enter for exact position.';
  }

  stage(): string {
    return this.first ? 'Opposite corner' : 'First corner';
  }
}

/** Centre rectangle: the centre first, then a corner. The rectangle is symmetric about the centre. */
export class CentreRectangleTool extends BaseTool {
  private centre: { p: Vec2; snap: SnapResult } | null = null;

  constructor(ctx: ToolContext) {
    super('rectangleCentre', ctx);
  }

  protected fieldsFor(): readonly NumericFieldSpec[] {
    return this.centre ? WH : XY;
  }

  protected press(sample: PointerSample): ToolResult {
    if (!this.centre) {
      this.centre = { p: sample.point, snap: sample.snap };
      this.numeric.clear();
      return {};
    }
    return this.complete(sample.point, sample.snap);
  }

  protected override enter(): ToolResult {
    if (!this.numeric.hasInput()) return {};
    if (this.anyTypedInvalid()) return { error: 'Type a number for each value.' };
    if (!this.centre) {
      const at = { x: this.typedOr(0, this.pointer?.point.x ?? 0), y: this.typedOr(1, this.pointer?.point.y ?? 0) };
      this.centre = { p: at, snap: freeSnap(at) };
      this.numeric.clear();
      return {};
    }
    const corner = this.cornerFrom(this.pointer?.point ?? this.centre.p);
    return this.complete(corner, freeSnap(corner));
  }

  private cornerFrom(cur: Vec2): Vec2 {
    const c = this.centre?.p ?? cur;
    const w = this.numeric.value(0);
    const h = this.numeric.value(1);
    return {
      x: c.x + (w !== null ? signOr(cur.x - c.x) * Math.abs(w) / 2 : cur.x - c.x),
      y: c.y + (h !== null ? signOr(cur.y - c.y) * Math.abs(h) / 2 : cur.y - c.y),
    };
  }

  private complete(corner: Vec2, snap: SnapResult): ToolResult {
    const centre = this.centre;
    if (!centre) return {};
    const c = centre.p;
    const other = { x: 2 * c.x - corner.x, y: 2 * c.y - corner.y };
    const b = new BatchBuilder(this.ctx.ids);
    // Typed sizes are full widths and heights, so they map straight onto the rectangle's sides.
    const w = this.numeric.value(0);
    const h = this.numeric.value(1);
    const typed = { width: w === null ? null : Math.abs(w), height: h === null ? null : Math.abs(h) };
    if (!addRectangle(b, other, corner, freeSnap(other), snap, typed)) {
      return { error: 'A rectangle needs a width and a height. Move the pointer further away.' };
    }
    this.centre = null;
    this.numeric.clear();
    return { commit: { kind: 'add', batch: b.build() } };
  }

  protected stepBack(): ToolResult {
    if (this.centre) {
      this.centre = null;
      this.numeric.clear();
      return {};
    }
    return this.cancel();
  }

  protected override measured(): readonly (number | null)[] {
    if (!this.centre) return this.pointer ? [this.pointer.point.x, this.pointer.point.y] : [];
    const c = this.pointer?.point ?? this.centre.p;
    return [2 * Math.abs(c.x - this.centre.p.x), 2 * Math.abs(c.y - this.centre.p.y)];
  }

  preview(): SketchPreview {
    if (!this.centre) return EMPTY_PREVIEW;
    const cur = this.pointer?.point ?? this.centre.p;
    const corner = this.cornerFrom(cur);
    const other = { x: 2 * this.centre.p.x - corner.x, y: 2 * this.centre.p.y - corner.y };
    return rectanglePreview(other, corner, undefined);
  }

  anchors(): readonly Anchor[] {
    return this.centre ? [{ p: this.centre.p, ref: null }] : [];
  }

  hint(): string {
    return this.centre
      ? 'Click a corner. Type Width, Tab, Height and Enter for exact size. Esc steps back.'
      : 'Click the centre. Type X, Tab, Y and Enter for exact position.';
  }

  stage(): string {
    return this.centre ? 'Corner' : 'Centre';
  }
}

/** Preview of an axis-aligned rectangle with live size labels. */
export function rectanglePreview(a: Vec2, c: Vec2, guide: { from: Vec2; to: Vec2 } | undefined): SketchPreview {
  const [p1, p2, p3, p4] = curvesOfRect(a, c);
  const w = Math.abs(c.x - a.x);
  const h = Math.abs(c.y - a.y);
  return {
    curves: [
      { kind: 'line', a: p1, b: p2 },
      { kind: 'line', a: p2, b: p3 },
      { kind: 'line', a: p3, b: p4 },
      { kind: 'line', a: p4, b: p1 },
    ],
    points: [p1, p2, p3, p4],
    guides: guide ? [guide] : [],
    labels:
      w > MIN_LENGTH && h > MIN_LENGTH
        ? [
            { at: { x: (p1.x + p2.x) / 2, y: Math.max(p1.y, p2.y) }, text: `${w.toFixed(2)} mm` },
            { at: { x: Math.max(p2.x, p3.x), y: (p2.y + p3.y) / 2 }, text: `${h.toFixed(2)} mm` },
          ]
        : [],
    highlight: null,
  };
}
