/** Slot and regular polygon tools. */
import { dist, angleOf, polar, sub, type Vec2 } from '../geometry/vec2';
import { signedAxisOffset, slotGeometry, type SlotGeometry } from '../geometry/slot';
import type { Curve } from '../geometry/curves';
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

/** Max polygon sides the tool accepts, to keep the batch readable. */
export const MAX_POLYGON_SIDES = 64;

function slotCurves(g: SlotGeometry): Curve[] {
  return [
    { kind: 'line', a: g.topStart, b: g.topEnd },
    { kind: 'line', a: g.bottomStart, b: g.bottomEnd },
    g.arc1,
    g.arc2,
  ];
}

/**
 * Slot by two centres and a width. The width is set by the pointer's distance
 * from the axis, or typed. The sides are tangent to the end arcs.
 */
export class SlotTool extends BaseTool {
  private c1: { p: Vec2; snap: SnapResult } | null = null;
  private c2: { p: Vec2; snap: SnapResult } | null = null;
  /** The centre-to-centre length when it was typed. Becomes a distance constraint. */
  private typedLength: number | null = null;

  constructor(ctx: ToolContext) {
    super('slot', ctx);
  }

  protected fieldsFor(): readonly NumericFieldSpec[] {
    if (!this.c1) return XY;
    if (!this.c2) return [{ label: 'Length', unit: 'mm' }];
    return [{ label: 'Width', unit: 'mm' }];
  }

  protected press(sample: PointerSample): ToolResult {
    if (!this.c1) {
      this.c1 = { p: sample.point, snap: sample.snap };
      this.numeric.clear();
      return {};
    }
    if (!this.c2) {
      if (dist(sample.point, this.c1.p) < MIN_LENGTH) return { error: 'The second centre must differ from the first.' };
      this.c2 = { p: sample.point, snap: sample.snap };
      this.numeric.clear();
      return {};
    }
    return this.complete(sample.point, sample.snap);
  }

  protected override enter(): ToolResult {
    if (!this.numeric.hasInput()) return {};
    if (this.anyTypedInvalid()) return { error: 'Type a number for each value.' };
    if (!this.c1) {
      const at = { x: this.typedOr(0, this.pointer?.point.x ?? 0), y: this.typedOr(1, this.pointer?.point.y ?? 0) };
      this.c1 = { p: at, snap: freeSnap(at) };
      this.numeric.clear();
      return {};
    }
    if (!this.c2) {
      const length = this.numeric.value(0);
      if (length === null) return {};
      if (length <= 0) return { error: 'The length must be greater than zero.' };
      const dir = this.pointer ? sub(this.pointer.point, this.c1.p) : { x: 1, y: 0 };
      const at = polar(this.c1.p, length, angleOf(dir));
      this.c2 = { p: at, snap: freeSnap(at) };
      this.typedLength = length;
      this.numeric.clear();
      return {};
    }
    const width = this.numeric.value(0);
    if (width === null) return {};
    if (width <= 0) return { error: 'The width must be greater than zero.' };
    const cur = this.pointer?.point ?? this.c2.p;
    return this.complete(cur, freeSnap(cur), width);
  }

  private halfWidthFrom(cur: Vec2): number {
    if (!this.c1 || !this.c2) return 0;
    const typed = this.numeric.value(0);
    if (typed !== null) return typed / 2;
    return Math.abs(signedAxisOffset(this.c1.p, this.c2.p, cur));
  }

  private complete(cursor: Vec2, snap: SnapResult, typedWidth?: number): ToolResult {
    const c1 = this.c1;
    const c2 = this.c2;
    if (!c1 || !c2) return {};
    const r = typedWidth !== undefined ? typedWidth / 2 : this.halfWidthFrom(cursor);
    if (r < MIN_LENGTH) return { error: 'The width must be greater than zero. Move the pointer away from the axis.' };
    const g = slotGeometry(c1.p, c2.p, r, cursor);
    if (!g) return { error: 'The slot needs two different centres.' };
    const b = new BatchBuilder(this.ctx.ids);
    const id1 = b.point(c1.p, c1.snap);
    const id2 = b.point(c2.p, c2.snap);
    const t1 = b.point(g.topStart);
    const t2 = b.point(g.topEnd);
    const b2 = b.point(g.bottomStart);
    const b1 = b.point(g.bottomEnd);
    const top = b.line(t1, t2);
    const bottom = b.line(b2, b1);
    const arc1 = b.arc(id1, t1, b1);
    const arc2 = b.arc(id2, b2, t2);
    b.constrain({ kind: 'tangent', a: top, b: arc1 });
    b.constrain({ kind: 'tangent', a: bottom, b: arc1 });
    b.constrain({ kind: 'tangent', a: top, b: arc2 });
    b.constrain({ kind: 'tangent', a: bottom, b: arc2 });
    b.constrain({ kind: 'equal', a: arc1, b: arc2 });
    if (typedWidth !== undefined) b.constrain({ kind: 'radius', entity: arc1, value: lengthExpr(typedWidth / 2) });
    if (this.typedLength !== null) {
      b.constrain({ kind: 'distance', a: { entity: id1, point: 'self' }, b: { entity: id2, point: 'self' }, value: lengthExpr(this.typedLength) });
    }
    b.onCircle(id1, r, c1.snap);
    b.onCircle(id2, r, c2.snap);
    b.deferImplied(snap);
    this.c1 = null;
    this.c2 = null;
    this.typedLength = null;
    this.numeric.clear();
    return { commit: { kind: 'add', batch: b.build() } };
  }

  protected stepBack(): ToolResult {
    if (this.c2) {
      this.c2 = null;
      this.typedLength = null;
      this.numeric.clear();
      return {};
    }
    if (this.c1) {
      this.c1 = null;
      this.numeric.clear();
      return {};
    }
    return this.cancel();
  }

  protected override measured(): readonly (number | null)[] {
    if (!this.pointer) return [];
    if (!this.c1) return [this.pointer.point.x, this.pointer.point.y];
    if (!this.c2) return [dist(this.pointer.point, this.c1.p)];
    return [2 * Math.abs(signedAxisOffset(this.c1.p, this.c2.p, this.pointer.point))];
  }

  preview(): SketchPreview {
    if (!this.c1) return EMPTY_PREVIEW;
    const cur = this.pointer?.point ?? this.c1.p;
    if (!this.c2) {
      return { ...EMPTY_PREVIEW, points: [this.c1.p, cur], guides: [{ from: this.c1.p, to: cur }] };
    }
    const r = this.halfWidthFrom(cur);
    const g = slotGeometry(this.c1.p, this.c2.p, r, cur);
    const curves = g ? slotCurves(g) : [];
    return {
      curves,
      points: [this.c1.p, this.c2.p],
      guides: [{ from: this.c1.p, to: this.c2.p }],
      labels: g ? [{ at: this.c2.p, text: `W ${(2 * r).toFixed(2)}` }] : [],
      highlight: null,
    };
  }

  anchors(): readonly Anchor[] {
    if (this.c2) return [{ p: this.c2.p, ref: null }];
    return this.c1 ? [{ p: this.c1.p, ref: null }] : [];
  }

  hint(): string {
    if (!this.c1) return 'Click the first end centre. Type X, Tab, Y and Enter for exact position.';
    if (!this.c2) return 'Click the second end centre. Type a length and Enter for an exact length. Esc steps back.';
    return 'Move to set the width, then click. Type a width and Enter for an exact width. Esc steps back.';
  }

  stage(): string {
    return !this.c1 ? 'First centre' : !this.c2 ? 'Second centre' : 'Width';
  }
}

/**
 * Regular polygon: the centre, then a vertex. The vertex sets the circumradius
 * and the angle of the first vertex. The sides are equal to each other, and a
 * construction circle is added at the centre.
 */
export class PolygonTool extends BaseTool {
  private centre: { p: Vec2; snap: SnapResult } | null = null;
  private sides = 6;

  constructor(ctx: ToolContext) {
    super('polygon', ctx);
  }

  protected fieldsFor(): readonly NumericFieldSpec[] {
    return this.centre ? [{ label: 'Sides', unit: '' }, { label: 'Radius', unit: 'mm' }] : XY;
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
    const r = this.numeric.value(1);
    if (r === null) {
      const sides = this.numeric.value(0);
      if (sides !== null) this.sides = Math.round(sides);
      return {};
    }
    const dir = this.pointer ? sub(this.pointer.point, this.centre.p) : { x: 1, y: 0 };
    const at = polar(this.centre.p, r, angleOf(dir));
    return this.complete(at, freeSnap(at));
  }

  /** Sides typed in the first field override the remembered count. */
  private sideCount(): number {
    const typed = this.numeric.value(0);
    return typed === null ? this.sides : Math.round(typed);
  }

  private complete(vertex: Vec2, snap: SnapResult): ToolResult {
    const centre = this.centre;
    if (!centre) return {};
    const n = this.sideCount();
    if (!Number.isFinite(n) || n < 3 || n > MAX_POLYGON_SIDES) {
      return { error: `A polygon needs between 3 and ${MAX_POLYGON_SIDES} sides.` };
    }
    const typedR = this.numeric.value(1);
    const r = typedR ?? dist(vertex, centre.p);
    if (r < MIN_LENGTH) return { error: 'The radius must be greater than zero. Move the pointer away from the centre.' };
    const theta0 = angleOf(sub(vertex, centre.p));
    const b = new BatchBuilder(this.ctx.ids);
    const cId = b.point(centre.p, centre.snap);
    const ids: string[] = [];
    for (let k = 0; k < n; k++) {
      const p = polar(centre.p, r, theta0 + (2 * Math.PI * k) / n);
      ids.push(b.point(p, k === 0 ? snap : null));
    }
    // Construction spokes from the centre to every vertex. Equal spokes put every vertex on one circle.
    const spokes: string[] = [];
    for (let k = 0; k < n; k++) spokes.push(b.line(cId, ids[k]!, null, true));
    for (let k = 0; k + 1 < spokes.length; k++) b.constrain({ kind: 'equal', a: spokes[k]!, b: spokes[k + 1]! });
    // Equal sides, so the equal spokes make the vertices equally spaced: a regular polygon.
    const lines: string[] = [];
    for (let k = 0; k < n; k++) lines.push(b.line(ids[k]!, ids[(k + 1) % n]!));
    for (let k = 0; k + 1 < lines.length; k++) b.constrain({ kind: 'equal', a: lines[k]!, b: lines[k + 1]! });
    if (typedR !== null) {
      b.constrain({ kind: 'distance', a: { entity: cId, point: 'self' }, b: { entity: ids[0]!, point: 'self' }, value: lengthExpr(r) });
    }
    b.deferImplied(snap);
    this.centre = null;
    this.sides = n;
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
    if (!this.pointer) return [];
    if (!this.centre) return [this.pointer.point.x, this.pointer.point.y];
    return [this.sideCount(), dist(this.pointer.point, this.centre.p)];
  }

  preview(): SketchPreview {
    if (!this.centre) return EMPTY_PREVIEW;
    const cur = this.pointer?.point ?? this.centre.p;
    const n = this.sideCount();
    const typedR = this.numeric.value(1);
    const r = typedR ?? dist(cur, this.centre.p);
    if (r < MIN_LENGTH || !Number.isFinite(n) || n < 3 || n > MAX_POLYGON_SIDES) {
      return { ...EMPTY_PREVIEW, points: [this.centre.p] };
    }
    const theta0 = angleOf(sub(cur, this.centre.p));
    const verts: Vec2[] = [];
    for (let k = 0; k < n; k++) verts.push(polar(this.centre.p, r, theta0 + (2 * Math.PI * k) / n));
    const curves: Curve[] = verts.map((v, k) => ({ kind: 'line', a: v, b: verts[(k + 1) % n]! }));
    return {
      curves,
      points: [this.centre.p],
      guides: [{ from: this.centre.p, to: cur }],
      labels: [{ at: cur, text: `${n} sides, R ${r.toFixed(2)}` }],
      highlight: null,
    };
  }

  anchors(): readonly Anchor[] {
    return this.centre ? [{ p: this.centre.p, ref: null }] : [];
  }

  hint(): string {
    return this.centre
      ? 'Click a vertex, or type Sides, Tab, Radius and Enter. Esc steps back.'
      : 'Click the polygon centre. Type X, Tab, Y and Enter for exact position.';
  }

  stage(): string {
    return this.centre ? 'Vertex' : 'Centre';
  }
}
