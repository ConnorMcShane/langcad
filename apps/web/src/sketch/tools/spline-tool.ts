import { dist, type Vec2 } from '../geometry/vec2';
import { sampleSpline } from '../geometry/spline';
import type { Anchor, SnapResult } from '../snap/types';
import { BaseTool } from './base';
import { BatchBuilder } from './builder';
import type { NumericFieldSpec } from './numeric';
import { MIN_LENGTH } from './tolerances';
import { EMPTY_PREVIEW, type PointerSample, type SketchPreview, type ToolContext, type ToolResult } from './types';

interface SplinePoint {
  readonly point: Vec2;
  readonly snap: SnapResult;
}

/** Draws one interpolating spline through the points the user clicks. */
export class SplineTool extends BaseTool {
  private points: SplinePoint[] = [];

  constructor(ctx: ToolContext) {
    super('spline', ctx);
  }

  protected fieldsFor(): readonly NumericFieldSpec[] {
    return [];
  }

  protected press(sample: PointerSample): ToolResult {
    if (this.points.some((p) => dist(p.point, sample.point) < MIN_LENGTH)) {
      return { error: 'Choose a different point for each part of the spline.' };
    }
    this.points = [...this.points, { point: sample.point, snap: sample.snap }];
    return { error: null };
  }

  protected override enter(): ToolResult {
    return this.finish();
  }

  protected override finish(): ToolResult {
    if (this.points.length < 2) return { error: 'A spline needs at least two different points.' };
    const builder = new BatchBuilder(this.ctx.ids);
    const controlPoints = this.points.map(({ point, snap }) => builder.point(point, snap));
    builder.spline(controlPoints);
    const batch = builder.build();
    this.points = [];
    return { commit: { kind: 'add', batch }, error: null };
  }

  protected stepBack(): ToolResult {
    if (this.points.length === 0) return this.cancel();
    this.points = this.points.slice(0, -1);
    return {};
  }

  preview(): SketchPreview {
    if (this.points.length === 0) return EMPTY_PREVIEW;
    const points = this.points.map((p) => p.point);
    const candidate = this.pointer?.point;
    if (candidate && dist(points[points.length - 1]!, candidate) >= MIN_LENGTH) points.push(candidate);
    const sampled = sampleSpline(points);
    const curves = sampled.slice(0, -1).map((a, i) => ({ kind: 'line' as const, a, b: sampled[i + 1]! }));
    return { ...EMPTY_PREVIEW, curves, points };
  }

  anchors(): readonly Anchor[] {
    const last = this.points[this.points.length - 1];
    return last ? [{ p: last.point, ref: null }] : [];
  }

  hint(): string {
    if (this.points.length === 0) return 'Click the first point of the spline.';
    return 'Click more points along the spline, then press Enter or double-click to finish. Esc removes the last point.';
  }

  stage(): string {
    return this.points.length === 0 ? 'Start spline' : 'Next spline point';
  }
}
