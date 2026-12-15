/** Point, line and polyline tools. */
import { angleOf, dist, polar, sub, type Vec2 } from '../geometry/vec2';
import { freeSnap } from '../snap/engine';
import type { Anchor, SnapResult } from '../snap/types';
import type { Id } from '../model/types';
import { BaseTool } from './base';
import { BatchBuilder, lengthExpr } from './builder';
import type { NumericFieldSpec } from './numeric';
import { MIN_LENGTH } from './tolerances';
import { EMPTY_PREVIEW, type PointerSample, type SketchPreview, type ToolContext, type ToolResult } from './types';

const XY: readonly NumericFieldSpec[] = [
  { label: 'X', unit: 'mm' },
  { label: 'Y', unit: 'mm' },
];
const LENGTH_ANGLE: readonly NumericFieldSpec[] = [
  { label: 'Length', unit: 'mm' },
  { label: 'Angle', unit: 'deg' },
];

/** Places single points. Each click is one point; the tool stays active for the next. */
export class PointTool extends BaseTool {
  constructor(ctx: ToolContext) {
    super('point', ctx);
  }

  protected fieldsFor(): readonly NumericFieldSpec[] {
    return XY;
  }

  protected press(sample: PointerSample): ToolResult {
    return this.placeAt(sample.point, sample.snap);
  }

  protected override enter(): ToolResult {
    if (!this.numeric.hasInput()) return {};
    if (this.anyTypedInvalid()) return { error: 'Type a number for each value.' };
    const at = this.typedPoint();
    return this.placeAt(at, freeSnap(at));
  }

  protected stepBack(): ToolResult {
    return this.cancel();
  }

  private typedPoint(): Vec2 {
    return {
      x: this.typedOr(0, this.pointer?.point.x ?? 0),
      y: this.typedOr(1, this.pointer?.point.y ?? 0),
    };
  }

  private placeAt(p: Vec2, snap: SnapResult): ToolResult {
    const b = new BatchBuilder(this.ctx.ids);
    b.point(p, snap);
    b.deferImplied(snap);
    this.numeric.clear();
    return { commit: { kind: 'add', batch: b.build() } };
  }

  protected override measured(): readonly (number | null)[] {
    return this.pointer ? [this.pointer.point.x, this.pointer.point.y] : [];
  }

  preview(): SketchPreview {
    const at = this.numeric.hasInput() ? this.typedPoint() : this.pointer?.point ?? null;
    return at ? { ...EMPTY_PREVIEW, points: [at] } : EMPTY_PREVIEW;
  }

  anchors(): readonly Anchor[] {
    return [];
  }

  hint(): string {
    return 'Click to place a point. Type X, Tab, Y and Enter for exact coordinates. Esc cancels.';
  }

  stage(): string {
    return 'Place point';
  }
}

interface Chain {
  /** Position of the chain's current end. */
  readonly p: Vec2;
  /** Id of the committed end point, or null before the first segment is committed. */
  readonly ref: Id | null;
  /** Snap that placed the start. Used when the first segment is committed. */
  readonly snap: SnapResult;
}

/**
 * Line tool. Each segment becomes one line entity, and the next segment starts
 * at the previous end, so the tool chains until Enter, double-click or Escape.
 * The polyline variant (closes = true) also ends the chain when a segment
 * finishes on the chain's first point, which closes the loop.
 */
export class LineTool extends BaseTool {
  private chain: Chain | null = null;
  /** Id of the first point committed in the current chain. Used to detect closing. */
  private chainFirst: Id | null = null;

  constructor(
    ctx: ToolContext,
    private readonly closes: boolean,
  ) {
    super(closes ? 'polyline' : 'line', ctx);
  }

  protected fieldsFor(): readonly NumericFieldSpec[] {
    return this.chain ? LENGTH_ANGLE : XY;
  }

  protected press(sample: PointerSample): ToolResult {
    if (!this.chain) {
      this.chain = { p: sample.point, ref: null, snap: sample.snap };
      this.chainFirst = null;
      this.numeric.clear();
      return {};
    }
    return this.commitSegment(this.chain, sample.point, sample.snap, null);
  }

  protected override enter(): ToolResult {
    if (!this.numeric.hasInput()) {
      return this.finish();
    }
    if (this.anyTypedInvalid()) return { error: 'Type a number for each value.' };
    if (!this.chain) {
      const at = {
        x: this.typedOr(0, this.pointer?.point.x ?? 0),
        y: this.typedOr(1, this.pointer?.point.y ?? 0),
      };
      this.chain = { p: at, ref: null, snap: freeSnap(at) };
      this.chainFirst = null;
      this.numeric.clear();
      return {};
    }
    const length = this.numeric.value(0) ?? this.pointerLength(this.chain.p);
    if (length <= 0) return { error: 'Length must be greater than zero.' };
    const end = this.typedEnd(this.chain.p, length);
    return this.commitSegment(this.chain, end, freeSnap(end), this.numeric.value(0));
  }

  protected override finish(): ToolResult {
    this.chain = null;
    this.chainFirst = null;
    this.numeric.clear();
    return {};
  }

  protected stepBack(): ToolResult {
    if (this.chain) {
      return this.finish();
    }
    return this.cancel();
  }

  /** Length from the chain start to the pointer, when no length is typed. */
  private pointerLength(from: Vec2): number {
    return this.pointer ? dist(this.pointer.point, from) : 0;
  }

  /** End point from typed length and/or angle. An untyped value follows the pointer. */
  private typedEnd(from: Vec2, length: number): Vec2 {
    const dir = this.pointer ? sub(this.pointer.point, from) : { x: 1, y: 0 };
    const typedAngle = this.numeric.value(1);
    const angle = typedAngle !== null ? (typedAngle * Math.PI) / 180 : angleOf(dir);
    return polar(from, length, angle);
  }

  private commitSegment(from: Chain, end: Vec2, endSnap: SnapResult, typedLength: number | null): ToolResult {
    if (dist(from.p, end) < MIN_LENGTH) return { error: 'The segment has no length. Click a different point.' };
    const b = new BatchBuilder(this.ctx.ids);
    const startId = from.ref ?? b.point(from.p, from.snap);
    const closing =
      this.closes && this.chainFirst !== null && endSnap.kind === 'endpoint' && endSnap.entityIds[0] === this.chainFirst;
    const endId = b.point(end, endSnap);
    b.line(startId, endId, endSnap);
    if (typedLength !== null) {
      b.constrain({
        kind: 'distance',
        a: { entity: startId, point: 'self' },
        b: { entity: endId, point: 'self' },
        value: lengthExpr(typedLength),
      });
    }
    b.deferImplied(endSnap);
    this.numeric.clear();
    if (closing) {
      this.chain = null;
      this.chainFirst = null;
    } else {
      this.chain = { p: end, ref: endId, snap: endSnap };
      this.chainFirst = this.chainFirst ?? startId;
    }
    return { commit: { kind: 'add', batch: b.build() } };
  }

  protected override measured(): readonly (number | null)[] {
    if (!this.pointer) return [];
    if (!this.chain) return [this.pointer.point.x, this.pointer.point.y];
    const v = sub(this.pointer.point, this.chain.p);
    return [Math.hypot(v.x, v.y), (angleOf(v) * 180) / Math.PI];
  }

  preview(): SketchPreview {
    if (!this.chain) return EMPTY_PREVIEW;
    const end = this.numeric.value(0) !== null ? this.typedEnd(this.chain.p, this.numeric.value(0) as number) : this.pointer?.point ?? null;
    if (!end) return EMPTY_PREVIEW;
    const len = dist(this.chain.p, end);
    const guides = this.pointer?.snap.guide && this.numeric.value(0) === null ? [this.pointer.snap.guide] : [];
    return {
      curves: [{ kind: 'line', a: this.chain.p, b: end }],
      points: [this.chain.p, end],
      guides,
      labels: len > MIN_LENGTH ? [{ at: { x: (this.chain.p.x + end.x) / 2, y: (this.chain.p.y + end.y) / 2 }, text: `${len.toFixed(2)} mm` }] : [],
      highlight: null,
    };
  }

  anchors(): readonly Anchor[] {
    return this.chain ? [{ p: this.chain.p, ref: this.chain.ref ? { entity: this.chain.ref, point: 'self' } : null }] : [];
  }

  hint(): string {
    if (!this.chain) return this.closes ? 'Click the start of the polyline.' : 'Click the start of the line.';
    return this.closes
      ? 'Click the next point. Click the first point to close. Enter or double-click to finish. Esc steps back.'
      : 'Click the next point. Enter or double-click to finish the chain. Esc steps back.';
  }

  stage(): string {
    return this.chain ? 'Next point' : 'Start point';
  }
}
