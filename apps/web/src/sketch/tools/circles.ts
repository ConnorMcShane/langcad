/** Circle tools: centre and radius, and three points. */
import { circumcentre, dist, polar, angleOf, sub, type Vec2 } from '../geometry/vec2';
import { freeSnap } from '../snap/engine';
import type { Anchor, SnapResult } from '../snap/types';
import { BaseTool } from './base';
import { BatchBuilder, lengthExpr } from './builder';
import type { NumericFieldSpec } from './numeric';
import { MIN_LENGTH, threePointError } from './tolerances';
import { EMPTY_PREVIEW, type PointerSample, type SketchPreview, type ToolContext, type ToolResult } from './types';

const XY: readonly NumericFieldSpec[] = [
  { label: 'X', unit: 'mm' },
  { label: 'Y', unit: 'mm' },
];
const RADIUS: readonly NumericFieldSpec[] = [{ label: 'Radius', unit: 'mm' }];

/** Centre first, then a point on the radius. The radius can be typed. */
export class CircleCentreTool extends BaseTool {
  private centre: { p: Vec2; snap: SnapResult } | null = null;

  constructor(ctx: ToolContext) {
    super('circleCentre', ctx);
  }

  protected fieldsFor(): readonly NumericFieldSpec[] {
    return this.centre ? RADIUS : XY;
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
    const r = this.numeric.value(0);
    if (r === null) return {};
    if (r <= 0) return { error: 'The radius must be greater than zero.' };
    const dir = this.pointer ? sub(this.pointer.point, this.centre.p) : { x: 1, y: 0 };
    const at = polar(this.centre.p, r, angleOf(dir));
    return this.complete(at, freeSnap(at));
  }

  private complete(edge: Vec2, snap: SnapResult): ToolResult {
    const centre = this.centre;
    if (!centre) return {};
    const r = this.numeric.value(0) ?? dist(edge, centre.p);
    if (r < MIN_LENGTH) return { error: 'The radius must be greater than zero. Move the pointer away from the centre.' };
    const b = new BatchBuilder(this.ctx.ids);
    const cId = b.point(centre.p, centre.snap);
    const circleId = b.circle(cId, r);
    if (this.numeric.value(0) !== null) {
      b.constrain({ kind: 'radius', entity: circleId, value: lengthExpr(r) });
    }
    b.onCircle(cId, r, snap);
    b.deferImplied(snap);
    b.deferImplied(centre.snap);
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
    if (!this.pointer) return [];
    if (!this.centre) return [this.pointer.point.x, this.pointer.point.y];
    return [dist(this.pointer.point, this.centre.p)];
  }

  preview(): SketchPreview {
    if (!this.centre) return EMPTY_PREVIEW;
    const cur = this.pointer?.point ?? this.centre.p;
    const r = this.numeric.value(0) ?? dist(cur, this.centre.p);
    if (r < MIN_LENGTH) return { ...EMPTY_PREVIEW, points: [this.centre.p] };
    const edge = polar(this.centre.p, r, angleOf(sub(cur, this.centre.p)));
    return {
      curves: [{ kind: 'circle', c: this.centre.p, r }],
      points: [this.centre.p],
      guides: [{ from: this.centre.p, to: edge }],
      labels: [{ at: edge, text: `R ${r.toFixed(2)}` }],
      highlight: null,
    };
  }

  anchors(): readonly Anchor[] {
    return this.centre ? [{ p: this.centre.p, ref: null }] : [];
  }

  hint(): string {
    return this.centre
      ? 'Click to set the radius, or type a radius and Enter. Esc steps back.'
      : 'Click the centre. Type X, Tab, Y and Enter for exact position.';
  }

  stage(): string {
    return this.centre ? 'Radius' : 'Centre';
  }
}

/** Circle through three points. The points are not sketch points: relations to curves are deferred. */
export class CircleThreePointTool extends BaseTool {
  private points: { p: Vec2; snap: SnapResult }[] = [];

  constructor(ctx: ToolContext) {
    super('circleThreePoint', ctx);
  }

  protected fieldsFor(): readonly NumericFieldSpec[] {
    return [];
  }

  protected press(sample: PointerSample): ToolResult {
    if (this.points.length < 2) {
      this.points = [...this.points, { p: sample.point, snap: sample.snap }];
      return {};
    }
    const [a, b] = this.points as [{ p: Vec2; snap: SnapResult }, { p: Vec2; snap: SnapResult }];
    const centre = circumcentre(a.p, b.p, sample.point);
    if (!centre) return { error: threePointError(a.p, b.p, sample.point) };
    const r = dist(centre, a.p);
    const batch = new BatchBuilder(this.ctx.ids);
    const cId = batch.point(centre);
    batch.circle(cId, r);
    batch.onCircle(cId, r, a.snap);
    batch.onCircle(cId, r, b.snap);
    batch.onCircle(cId, r, sample.snap);
    batch.deferImplied(a.snap);
    batch.deferImplied(b.snap);
    batch.deferImplied(sample.snap);
    this.points = [];
    return { commit: { kind: 'add', batch: batch.build() } };
  }

  protected stepBack(): ToolResult {
    if (this.points.length > 0) {
      this.points = this.points.slice(0, -1);
      return {};
    }
    return this.cancel();
  }

  preview(): SketchPreview {
    const pts = this.points.map((p) => p.p);
    const cur = this.pointer?.point;
    if (pts.length === 0) return cur ? { ...EMPTY_PREVIEW, points: [cur] } : EMPTY_PREVIEW;
    if (pts.length === 1) return { ...EMPTY_PREVIEW, points: cur ? [pts[0]!, cur] : pts, guides: cur ? [{ from: pts[0]!, to: cur }] : [] };
    if (!cur) return { ...EMPTY_PREVIEW, points: pts };
    const centre = circumcentre(pts[0]!, pts[1]!, cur);
    if (!centre) return { ...EMPTY_PREVIEW, points: [...pts, cur] };
    const r = dist(centre, pts[0]!);
    return { curves: [{ kind: 'circle', c: centre, r }], points: [...pts, cur], guides: [], labels: [{ at: centre, text: `R ${r.toFixed(2)}` }], highlight: null };
  }

  anchors(): readonly Anchor[] {
    return [];
  }

  hint(): string {
    const n = this.points.length;
    return n === 0 ? 'Click the first point on the circle.' : n === 1 ? 'Click the second point on the circle.' : 'Click the third point. Esc steps back.';
  }

  stage(): string {
    return `Point ${this.points.length + 1} of 3`;
  }
}
