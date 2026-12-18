/**
 * The ellipse tool (P8-07). Three clicks: the centre, the end of the major axis (which sets the major radius and the
 * rotation), then a point that sets the minor radius, measured across the major axis. When that point is farther than the
 * major radius, the two roles swap (the axis turns a quarter turn), so the stored major radius is always the larger.
 * Constraints on an ellipse are out of scope for P8-07.
 */
import { angleOf, dist, dot, sub, type Vec2 } from '../geometry/vec2';
import type { Anchor, SnapResult } from '../snap/types';
import { BaseTool } from './base';
import { BatchBuilder } from './builder';
import type { NumericFieldSpec } from './numeric';
import { MIN_LENGTH } from './tolerances';
import { EMPTY_PREVIEW, type PointerSample, type SketchPreview, type ToolContext, type ToolResult } from './types';

const OUTLINE_SEGMENTS = 128;

/** The ellipse a centre, an axis end and a pointer define: its major and minor radius (mm) and rotation (radians). */
export function ellipseFromPicks(centre: Vec2, axisEnd: Vec2, pointer: Vec2): { major: number; minor: number; rotation: number } {
  const major0 = dist(axisEnd, centre);
  const rotation0 = angleOf(sub(axisEnd, centre));
  const normal = { x: -Math.sin(rotation0), y: Math.cos(rotation0) };
  const minor0 = Math.abs(dot(sub(pointer, centre), normal));
  if (minor0 > major0) return { major: minor0, minor: major0, rotation: rotation0 + Math.PI / 2 };
  return { major: major0, minor: minor0, rotation: rotation0 };
}

export class EllipseTool extends BaseTool {
  private centre: { p: Vec2; snap: SnapResult } | null = null;
  private axisEnd: Vec2 | null = null;

  constructor(ctx: ToolContext) {
    super('ellipse', ctx);
  }

  protected fieldsFor(): readonly NumericFieldSpec[] {
    return this.centre ? [] : [{ label: 'X', unit: 'mm' }, { label: 'Y', unit: 'mm' }];
  }

  protected press(sample: PointerSample): ToolResult {
    if (!this.centre) {
      this.centre = { p: sample.point, snap: sample.snap };
      this.numeric.clear();
      return {};
    }
    if (!this.axisEnd) {
      if (dist(sample.point, this.centre.p) < MIN_LENGTH) return { error: 'The end of the major axis must be away from the centre.' };
      this.axisEnd = sample.point;
      return {};
    }
    return this.complete(sample.point, sample.snap);
  }

  private complete(at: Vec2, snap: SnapResult): ToolResult {
    const centre = this.centre;
    const axisEnd = this.axisEnd;
    if (!centre || !axisEnd) return {};
    const { major, minor, rotation } = ellipseFromPicks(centre.p, axisEnd, at);
    if (minor < MIN_LENGTH) return { error: 'The minor radius must be greater than zero. Move the point away from the major axis.' };
    const b = new BatchBuilder(this.ctx.ids);
    const cId = b.point(centre.p, centre.snap);
    b.ellipse(cId, major, minor, rotation);
    b.deferImplied(snap);
    b.deferImplied(centre.snap);
    this.centre = null;
    this.axisEnd = null;
    this.numeric.clear();
    return { commit: { kind: 'add', batch: b.build() } };
  }

  protected stepBack(): ToolResult {
    if (this.axisEnd) {
      this.axisEnd = null;
      return {};
    }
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
    if (!this.axisEnd) return [dist(this.pointer.point, this.centre.p)];
    return [];
  }

  preview(): SketchPreview {
    if (!this.centre) return EMPTY_PREVIEW;
    const cur = this.pointer?.point ?? this.centre.p;
    if (!this.axisEnd) {
      return { ...EMPTY_PREVIEW, points: [this.centre.p], guides: [{ from: this.centre.p, to: cur }] };
    }
    const { major, minor, rotation } = ellipseFromPicks(this.centre.p, this.axisEnd, cur);
    const guides: { from: Vec2; to: Vec2 }[] = [{ from: this.centre.p, to: this.axisEnd }];
    const cr = Math.cos(rotation);
    const sr = Math.sin(rotation);
    let prev: Vec2 | null = null;
    for (let i = 0; i <= OUTLINE_SEGMENTS; i++) {
      const t = (2 * Math.PI * i) / OUTLINE_SEGMENTS;
      const x = major * Math.cos(t);
      const y = minor * Math.sin(t);
      const q = { x: this.centre.p.x + x * cr - y * sr, y: this.centre.p.y + x * sr + y * cr };
      if (prev) guides.push({ from: prev, to: q });
      prev = q;
    }
    return { ...EMPTY_PREVIEW, points: [this.centre.p], guides, labels: [{ at: this.axisEnd, text: `A ${major.toFixed(2)} B ${minor.toFixed(2)}` }], highlight: null };
  }

  anchors(): readonly Anchor[] {
    const out: Anchor[] = [];
    if (this.centre) out.push({ p: this.centre.p, ref: null });
    if (this.axisEnd) out.push({ p: this.axisEnd, ref: null });
    return out;
  }

  stage(): string {
    if (!this.centre) return 'Centre';
    return this.axisEnd ? 'Minor radius' : 'Major axis';
  }

  hint(): string {
    if (!this.centre) return 'Click the centre of the ellipse.';
    if (!this.axisEnd) return 'Click the end of the major axis. Esc steps back.';
    return 'Click to set the minor radius, across the major axis. Esc steps back.';
  }
}
