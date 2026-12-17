/**
 * Rounded rectangle: four lines and four arcs. Each arc is tangent to the two sides it joins, and the four radii
 * are equal, so one radius size changes all four corners. Typed width and height are the overall sizes, measured
 * between the sides, as on the plain rectangle. The corner points are not entities, so a snap at a corner gives
 * the position only: its relation to another point is not kept (the limits in P3-12).
 */
import { arcCentreStartEnd, type Curve } from '../geometry/curves';
import type { Vec2 } from '../geometry/vec2';
import { freeSnap } from '../snap/engine';
import type { Anchor, SnapResult } from '../snap/types';
import { BaseTool } from './base';
import { BatchBuilder, lengthExpr } from './builder';
import type { NumericFieldSpec } from './numeric';
import { rectanglePreview, type TypedSize } from './rectangles';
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
const RADIUS: readonly NumericFieldSpec[] = [{ label: 'Radius', unit: 'mm' }];

/** A side or an arc's end points. Sides run bottom (+x), right (+y), top (-x), left (-y). */
interface Segment {
  readonly s: Vec2;
  readonly e: Vec2;
}

export interface RoundedOutline {
  /** Sides, in order: bottom, right, top, left. Each runs from its start to its end. */
  readonly sides: readonly [Segment, Segment, Segment, Segment];
  /**
   * Corners, in order: bottom right, top right, top left, bottom left. Each is a counter-clockwise arc from its start
   * to its end. Corner i starts where side i ends, and ends where side i+1 starts.
   */
  readonly corners: readonly { readonly centre: Vec2; readonly start: Vec2; readonly end: Vec2 }[];
}

/** The outline of a rounded rectangle with corners a and c and radius r. The caller checks r with radiusRefusal. */
export function roundedOutline(a: Vec2, c: Vec2, r: number): RoundedOutline {
  const x0 = Math.min(a.x, c.x);
  const x1 = Math.max(a.x, c.x);
  const y0 = Math.min(a.y, c.y);
  const y1 = Math.max(a.y, c.y);
  return {
    sides: [
      { s: { x: x0 + r, y: y0 }, e: { x: x1 - r, y: y0 } },
      { s: { x: x1, y: y0 + r }, e: { x: x1, y: y1 - r } },
      { s: { x: x1 - r, y: y1 }, e: { x: x0 + r, y: y1 } },
      { s: { x: x0, y: y1 - r }, e: { x: x0, y: y0 + r } },
    ],
    corners: [
      { centre: { x: x1 - r, y: y0 + r }, start: { x: x1 - r, y: y0 }, end: { x: x1, y: y0 + r } },
      { centre: { x: x1 - r, y: y1 - r }, start: { x: x1, y: y1 - r }, end: { x: x1 - r, y: y1 } },
      { centre: { x: x0 + r, y: y1 - r }, start: { x: x0 + r, y: y1 }, end: { x: x0, y: y1 - r } },
      { centre: { x: x0 + r, y: y0 + r }, start: { x: x0, y: y0 + r }, end: { x: x0 + r, y: y0 } },
    ],
  };
}

/** Half the shorter side: the largest radius the rectangle can take (a radius equal to it leaves no side). */
export function halfShorterSide(a: Vec2, c: Vec2): number {
  return Math.min(Math.abs(c.x - a.x), Math.abs(c.y - a.y)) / 2;
}

/** Why a radius cannot be used on this rectangle, in words, or null when it can. */
export function radiusRefusal(a: Vec2, c: Vec2, r: number): string | null {
  if (!(r > MIN_LENGTH)) return 'A radius needs a value above zero. Type a radius, or move the pointer further from the corner.';
  const half = halfShorterSide(a, c);
  if (r > half - MIN_LENGTH) {
    return `The radius is too large for this rectangle. It can be at most ${formatMm(half - MIN_LENGTH)} mm, half the shorter side.`;
  }
  return null;
}

/**
 * The radius a pointer gives, measured from the nearest corner of the box: the mean of its offsets along x and y, so
 * the radius grows as the pointer moves into the box.
 */
export function pointerRadius(a: Vec2, c: Vec2, p: Vec2): number {
  const x0 = Math.min(a.x, c.x);
  const x1 = Math.max(a.x, c.x);
  const y0 = Math.min(a.y, c.y);
  const y1 = Math.max(a.y, c.y);
  const nx = Math.abs(p.x - x0) <= Math.abs(p.x - x1) ? x0 : x1;
  const ny = Math.abs(p.y - y0) <= Math.abs(p.y - y1) ? y0 : y1;
  return (Math.abs(p.x - nx) + Math.abs(p.y - ny)) / 2;
}

function formatMm(v: number): string {
  return (Math.round(v * 100) / 100).toFixed(2);
}

/**
 * Adds a rounded rectangle between opposite corners a and c with radius r. Typed sizes are recorded as dimensions.
 * Returns false when the rectangle has no area. The radius must already be checked with radiusRefusal.
 */
export function addRoundedRectangle(b: BatchBuilder, a: Vec2, c: Vec2, r: number, snapA: SnapResult, snapC: SnapResult, typed: TypedSize): boolean {
  if (Math.abs(c.x - a.x) < MIN_LENGTH || Math.abs(c.y - a.y) < MIN_LENGTH) return false;
  const out = roundedOutline(a, c, r);
  // One point per joint: a corner's start is the end of the side before it, and its end is the start of the side after
  // it. Sharing the point makes the joint exact, so no coincident relations are needed (separate points with
  // coincident relations made every tangent redundant to the solver).
  const joint = out.corners.map((k) => ({ start: b.point(k.start), end: b.point(k.end), centre: b.point(k.centre) }));
  const side = out.sides.map((_, i) => {
    const before = (i + 3) % 4;
    const s = joint[before]!.end;
    const e = joint[i]!.start;
    return { s, e, line: b.line(s, e) };
  });
  const corner = joint.map((j, i) => ({ arc: b.arc(j.centre, j.start, j.end), i }));
  for (let i = 0; i < 4; i++) {
    const next = (i + 1) % 4;
    b.constrain({ kind: 'tangent', a: side[i]!.line, b: corner[i]!.arc });
    b.constrain({ kind: 'tangent', a: side[next]!.line, b: corner[i]!.arc });
  }
  b.constrain({ kind: 'horizontal', line: side[0]!.line });
  b.constrain({ kind: 'horizontal', line: side[2]!.line });
  b.constrain({ kind: 'vertical', line: side[1]!.line });
  b.constrain({ kind: 'vertical', line: side[3]!.line });
  // One radius size: the first corner is sized, and the other three are equal to it.
  b.constrain({ kind: 'radius', entity: corner[0]!.arc, value: lengthExpr(r) });
  b.constrain({ kind: 'equal', a: corner[0]!.arc, b: corner[1]!.arc });
  b.constrain({ kind: 'equal', a: corner[1]!.arc, b: corner[2]!.arc });
  b.constrain({ kind: 'equal', a: corner[2]!.arc, b: corner[3]!.arc });
  // Typed sizes measure between the sides: the left side's point to the right side's point, and the bottom side's
  // point to the top side's point. The points are ordered along the positive axis, so the values are positive.
  if (typed.width !== null) {
    b.constrain({
      kind: 'horizontalDistance',
      a: { entity: side[3]!.s, point: 'self' },
      b: { entity: side[1]!.s, point: 'self' },
      value: lengthExpr(Math.abs(typed.width)),
    });
  }
  if (typed.height !== null) {
    b.constrain({
      kind: 'verticalDistance',
      a: { entity: side[0]!.s, point: 'self' },
      b: { entity: side[2]!.s, point: 'self' },
      value: lengthExpr(Math.abs(typed.height)),
    });
  }
  b.deferImplied(snapC);
  b.deferImplied(snapA);
  return true;
}

/** Preview of a rounded rectangle, with its size labels and the radius label. */
export function roundedPreview(a: Vec2, c: Vec2, r: number): SketchPreview {
  const out = roundedOutline(a, c, r);
  const curves: Curve[] = out.sides.map((sd) => ({ kind: 'line', a: sd.s, b: sd.e }));
  for (const k of out.corners) {
    const arc = arcCentreStartEnd(k.centre, k.start, k.end);
    if (arc) curves.push(arc);
  }
  const w = Math.abs(c.x - a.x);
  const h = Math.abs(c.y - a.y);
  const x1 = Math.max(a.x, c.x);
  const y1 = Math.max(a.y, c.y);
  const k = out.corners[1]!.centre;
  const diagonal = { x: k.x + (r * Math.SQRT1_2), y: k.y + (r * Math.SQRT1_2) };
  return {
    curves,
    points: out.sides.flatMap((sd) => [sd.s, sd.e]),
    guides: [],
    labels: [
      { at: { x: (Math.min(a.x, c.x) + x1) / 2, y: Math.min(a.y, c.y) }, text: `${formatMm(w)} mm` },
      { at: { x: x1, y: (Math.min(a.y, c.y) + y1) / 2 }, text: `${formatMm(h)} mm` },
      { at: diagonal, text: `R ${formatMm(r)} mm` },
    ],
    highlight: null,
  };
}

/** Corner rounded rectangle: the first corner, the opposite corner, then the radius by pointer or typed. */
export class RoundedRectangleTool extends BaseTool {
  private first: { p: Vec2; snap: SnapResult } | null = null;
  private second: { p: Vec2; snap: SnapResult; typed: TypedSize } | null = null;

  constructor(ctx: ToolContext) {
    super('rectangleRounded', ctx);
  }

  protected fieldsFor(): readonly NumericFieldSpec[] {
    if (!this.first) return XY;
    return this.second ? RADIUS : WH;
  }

  protected press(sample: PointerSample): ToolResult {
    if (!this.first) {
      this.first = { p: sample.point, snap: sample.snap };
      this.numeric.clear();
      return {};
    }
    if (!this.second) return this.takeCorner(sample.point, sample.snap);
    return this.commit(pointerRadius(this.first.p, this.second.p, sample.point));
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
    if (!this.second) {
      const ref = this.first.p;
      const cur = this.pointer?.point ?? ref;
      const w = this.numeric.value(0);
      const h = this.numeric.value(1);
      const corner = {
        x: ref.x + (w !== null ? signOr(cur.x - ref.x) * Math.abs(w) : cur.x - ref.x),
        y: ref.y + (h !== null ? signOr(cur.y - ref.y) * Math.abs(h) : cur.y - ref.y),
      };
      return this.takeCorner(corner, freeSnap(corner));
    }
    const r = this.numeric.value(0);
    if (r === null) return {};
    return this.commit(r);
  }

  /** Keeps the opposite corner (and the typed sizes), and moves on to the radius. A flat box is refused. */
  private takeCorner(corner: Vec2, snap: SnapResult): ToolResult {
    const first = this.first;
    if (!first) return {};
    if (Math.abs(corner.x - first.p.x) < MIN_LENGTH || Math.abs(corner.y - first.p.y) < MIN_LENGTH) {
      return { error: 'A rounded rectangle needs a width and a height. Move the pointer further away.' };
    }
    const typed = { width: this.numeric.value(0), height: this.numeric.value(1) };
    this.second = { p: corner, snap, typed };
    this.numeric.clear();
    return {};
  }

  /** Builds the rectangle with radius r, or refuses it in words and keeps the radius stage open. */
  private commit(r: number): ToolResult {
    const first = this.first;
    const second = this.second;
    if (!first || !second) return {};
    const refusal = radiusRefusal(first.p, second.p, r);
    if (refusal) return { error: refusal };
    const b = new BatchBuilder(this.ctx.ids);
    if (!addRoundedRectangle(b, first.p, second.p, r, first.snap, second.snap, second.typed)) {
      return { error: 'A rounded rectangle needs a width and a height. Move the pointer further away.' };
    }
    this.first = null;
    this.second = null;
    this.numeric.clear();
    return { commit: { kind: 'add', batch: b.build() } };
  }

  protected stepBack(): ToolResult {
    if (this.second) {
      this.second = null;
      this.numeric.clear();
      return {};
    }
    if (this.first) {
      this.first = null;
      this.numeric.clear();
      return {};
    }
    return this.cancel();
  }

  protected override measured(): readonly (number | null)[] {
    if (!this.first) return this.pointer ? [this.pointer.point.x, this.pointer.point.y] : [];
    if (!this.second) {
      const c = this.pointer?.point ?? this.first.p;
      return [Math.abs(c.x - this.first.p.x), Math.abs(c.y - this.first.p.y)];
    }
    return [pointerRadius(this.first.p, this.second.p, this.pointer?.point ?? this.second.p)];
  }

  preview(): SketchPreview {
    if (!this.first) return EMPTY_PREVIEW;
    if (!this.second) {
      const cur = this.pointer?.point ?? this.first.p;
      const w = this.numeric.value(0);
      const h = this.numeric.value(1);
      const corner = {
        x: this.first.p.x + (w !== null ? signOr(cur.x - this.first.p.x) * Math.abs(w) : cur.x - this.first.p.x),
        y: this.first.p.y + (h !== null ? signOr(cur.y - this.first.p.y) * Math.abs(h) : cur.y - this.first.p.y),
      };
      return rectanglePreview(this.first.p, corner, this.pointer?.snap.guide);
    }
    const typed = this.numeric.value(0);
    const r = typed ?? pointerRadius(this.first.p, this.second.p, this.pointer?.point ?? this.second.p);
    // A radius that cannot be used is not drawn: the plain box shows the corners while the message says why.
    if (radiusRefusal(this.first.p, this.second.p, r) !== null) return rectanglePreview(this.first.p, this.second.p, undefined);
    return roundedPreview(this.first.p, this.second.p, r);
  }

  anchors(): readonly Anchor[] {
    return this.first ? [{ p: this.first.p, ref: null }] : [];
  }

  hint(): string {
    if (!this.first) return 'Click the first corner. Type X, Tab, Y and Enter for exact position.';
    if (!this.second) return 'Click the opposite corner. Type Width, Tab, Height and Enter for exact size. Esc steps back.';
    return 'Move the pointer to set the radius, and click, or type Radius and Enter. Esc steps back.';
  }

  stage(): string {
    if (!this.first) return 'First corner';
    return this.second ? 'Radius' : 'Opposite corner';
  }
}

function signOr(v: number): number {
  return v < 0 ? -1 : 1;
}
