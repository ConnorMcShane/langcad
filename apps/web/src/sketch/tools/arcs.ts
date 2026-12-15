/**
 * Arc tools: three points, centre-start-end, and tangent from a line end.
 * Arcs are counter-clockwise from start to end, as the schema requires. The
 * tangent arc constrains itself tangent to the line it leaves.
 */
import { angleOf, dist, polar, sub, type Vec2 } from '../geometry/vec2';
import { arcCentreStartEnd, arcThroughPoints, tangentArc, type ArcCurve, type Curve } from '../geometry/curves';
import type { ResolvedSketch } from '../geometry/resolve';
import { freeSnap } from '../snap/engine';
import type { Anchor, SnapResult } from '../snap/types';
import type { Id } from '../model/types';
import { BaseTool } from './base';
import { BatchBuilder } from './builder';
import type { NumericFieldSpec } from './numeric';
import { MIN_LENGTH, threePointError } from './tolerances';
import { EMPTY_PREVIEW, type PointerSample, type SketchPreview, type ToolContext, type ToolResult } from './types';

const XY: readonly NumericFieldSpec[] = [
  { label: 'X', unit: 'mm' },
  { label: 'Y', unit: 'mm' },
];
const RADIUS: readonly NumericFieldSpec[] = [{ label: 'Radius', unit: 'mm' }];
const SWEEP: readonly NumericFieldSpec[] = [{ label: 'Sweep', unit: 'deg' }];
/** Relative distance from the radius within which a snapped end point counts as on it. */
const ARC_RIM_TOLERANCE = 1e-3;

interface Placed {
  readonly p: Vec2;
  readonly snap: SnapResult;
}

function previewArc(arc: ArcCurve | null, guides: { from: Vec2; to: Vec2 }[], points: Vec2[], labels: { at: Vec2; text: string }[] = []): SketchPreview {
  const curves: Curve[] = arc ? [arc] : [];
  return { curves, points, guides, labels, highlight: null };
}

/** Three-point arc: start, end, then a point the arc passes through. */
export class ArcThreePointTool extends BaseTool {
  private placed: Placed[] = [];

  constructor(ctx: ToolContext) {
    super('arcThreePoint', ctx);
  }

  protected fieldsFor(): readonly NumericFieldSpec[] {
    return [];
  }

  protected press(sample: PointerSample): ToolResult {
    if (this.placed.length < 2) {
      this.placed = [...this.placed, { p: sample.point, snap: sample.snap }];
      return {};
    }
    const [start, end] = this.placed as [Placed, Placed];
    const through = sample.point;
    const found = arcThroughPoints(start.p, through, end.p);
    if (!found) return { error: threePointError(start.p, through, end.p) };
    const b = new BatchBuilder(this.ctx.ids);
    const centre = b.point(found.arc.c);
    const sId = b.point(start.p, start.snap);
    const eId = b.point(end.p, end.snap);
    b.arc(centre, found.startIsFirst ? sId : eId, found.startIsFirst ? eId : sId);
    b.onCircle(centre, found.arc.r, sample.snap);
    b.deferImplied(start.snap);
    b.deferImplied(end.snap);
    b.deferImplied(sample.snap);
    this.placed = [];
    return { commit: { kind: 'add', batch: b.build() } };
  }

  protected stepBack(): ToolResult {
    if (this.placed.length > 0) {
      this.placed = this.placed.slice(0, -1);
      return {};
    }
    return this.cancel();
  }

  preview(): SketchPreview {
    const cur = this.pointer?.point ?? null;
    const pts = this.placed.map((p) => p.p);
    if (this.placed.length === 0) return cur ? { ...EMPTY_PREVIEW, points: [cur] } : EMPTY_PREVIEW;
    if (this.placed.length === 1) {
      return previewArc(null, cur ? [{ from: pts[0]!, to: cur }] : [], cur ? [pts[0]!, cur] : pts);
    }
    if (!cur) return previewArc(null, [], pts);
    const found = arcThroughPoints(pts[0]!, cur, pts[1]!);
    return previewArc(found?.arc ?? null, [], [...pts, cur]);
  }

  anchors(): readonly Anchor[] {
    return this.placed.length === 1 ? [{ p: this.placed[0]!.p, ref: null }] : [];
  }

  hint(): string {
    const n = this.placed.length;
    return n === 0 ? 'Click the arc start.' : n === 1 ? 'Click the arc end.' : 'Click a point the arc passes through. Esc steps back.';
  }

  stage(): string {
    return ['Start', 'End', 'Through point'][this.placed.length] ?? 'Through point';
  }
}

/** Centre-start-end arc: the centre, then the start (sets the radius), then the end (sets the sweep). */
export class ArcCentreTool extends BaseTool {
  private centre: Placed | null = null;
  private start: Placed | null = null;

  constructor(ctx: ToolContext) {
    super('arcCentre', ctx);
  }

  protected fieldsFor(): readonly NumericFieldSpec[] {
    if (!this.centre) return XY;
    if (!this.start) return RADIUS;
    return SWEEP;
  }

  protected press(sample: PointerSample): ToolResult {
    if (!this.centre) {
      this.centre = { p: sample.point, snap: sample.snap };
      this.numeric.clear();
      return {};
    }
    if (!this.start) {
      if (dist(sample.point, this.centre.p) < MIN_LENGTH) return { error: 'Move the start point away from the centre.' };
      this.start = { p: sample.point, snap: sample.snap };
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
    if (!this.start) {
      const r = this.numeric.value(0);
      if (r === null) return {};
      if (r <= 0) return { error: 'The radius must be greater than zero.' };
      const dir = this.pointer ? sub(this.pointer.point, this.centre.p) : { x: 1, y: 0 };
      const at = polar(this.centre.p, r, angleOf(dir));
      this.start = { p: at, snap: freeSnap(at) };
      this.numeric.clear();
      return {};
    }
    const sweep = this.numeric.value(0);
    if (sweep === null) return {};
    if (sweep <= 0 || sweep > 360) return { error: 'The sweep must be between 0 and 360 degrees.' };
    const r = dist(this.centre.p, this.start.p);
    const at = polar(this.centre.p, r, angleOf(sub(this.start.p, this.centre.p)) + (sweep * Math.PI) / 180);
    return this.complete(at, freeSnap(at));
  }

  private complete(end: Vec2, endSnap: SnapResult): ToolResult {
    const centre = this.centre;
    const start = this.start;
    if (!centre || !start) return {};
    // The end lies on the arc's radius, so it is projected onto that circle before it is stored.
    const r = dist(centre.p, start.p);
    const rim = polar(centre.p, r, angleOf(sub(end, centre.p)));
    const arc = arcCentreStartEnd(centre.p, start.p, rim);
    if (!arc || dist(start.p, rim) < MIN_LENGTH) return { error: 'The end point must be away from the start point.' };
    // An end snapped to an existing point is kept only when that point is on the radius, or the solver would be given a conflict.
    const snapsToPoint = endSnap.implies.some((i) => i.kind === 'coincident');
    if (snapsToPoint && dist(end, rim) > ARC_RIM_TOLERANCE * r) {
      return { error: 'That point is not on the arc radius. Snap to a point on the radius, or move off the point.' };
    }
    const b = new BatchBuilder(this.ctx.ids);
    const cId = b.point(centre.p, centre.snap);
    const sId = b.point(start.p, start.snap);
    const eId = b.point(rim, endSnap);
    b.arc(cId, sId, eId);
    b.deferImplied(endSnap);
    this.centre = null;
    this.start = null;
    this.numeric.clear();
    return { commit: { kind: 'add', batch: b.build() } };
  }

  protected stepBack(): ToolResult {
    if (this.start) {
      this.start = null;
      this.numeric.clear();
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
    if (!this.start) return [dist(this.pointer.point, this.centre.p)];
    return [];
  }

  preview(): SketchPreview {
    if (!this.centre) return this.pointer ? { ...EMPTY_PREVIEW, points: [this.pointer.point] } : EMPTY_PREVIEW;
    const cur = this.pointer?.point ?? this.centre.p;
    if (!this.start) {
      const r = dist(cur, this.centre.p);
      return { ...previewArc(null, [{ from: this.centre.p, to: cur }], [this.centre.p], r > MIN_LENGTH ? [{ at: cur, text: `R ${r.toFixed(2)}` }] : []) };
    }
    const arc = arcCentreStartEnd(this.centre.p, this.start.p, cur);
    return previewArc(arc && dist(this.start.p, cur) > MIN_LENGTH ? arc : null, [{ from: this.centre.p, to: this.start.p }], [this.centre.p, this.start.p, cur]);
  }

  anchors(): readonly Anchor[] {
    if (this.start) return [{ p: this.start.p, ref: null }];
    return this.centre ? [{ p: this.centre.p, ref: null }] : [];
  }

  hint(): string {
    if (!this.centre) return 'Click the arc centre. Type X, Tab, Y and Enter for exact position.';
    if (!this.start) return 'Click the arc start. Type a radius and Enter for an exact radius. Esc steps back.';
    return 'Click the arc end (counter-clockwise from the start). Type a sweep and Enter. Esc steps back.';
  }

  stage(): string {
    return !this.centre ? 'Centre' : !this.start ? 'Start' : 'End';
  }
}

/**
 * Tangent arc. Its start must be the end of an existing line. The arc leaves
 * that line along its direction and passes through the clicked end point.
 */
export class ArcTangentTool extends BaseTool {
  private start: { p: Vec2; snap: SnapResult; line: Id; dir: Vec2 } | null = null;

  constructor(ctx: ToolContext) {
    super('arcTangent', ctx);
  }

  protected fieldsFor(): readonly NumericFieldSpec[] {
    return [];
  }

  protected press(sample: PointerSample): ToolResult {
    if (!this.start) {
      const found = lineEndAt(this.ctx.sketch(), sample.snap);
      if (!found) return { error: 'Start the tangent arc at the end of a line. Snap to an end point.' };
      this.start = { p: sample.point, snap: sample.snap, line: found.line, dir: found.dir };
      return {};
    }
    const geometry = tangentArc(this.start.p, this.start.dir, sample.point);
    if (!geometry || dist(this.start.p, sample.point) < MIN_LENGTH) {
      return { error: 'Pick an end point that is off the tangent line.' };
    }
    const b = new BatchBuilder(this.ctx.ids);
    const sId = b.point(this.start.p, this.start.snap);
    const eId = b.point(sample.point, sample.snap);
    const cId = b.point(geometry.arc.c);
    const arcId = geometry.startIsCcw ? b.arc(cId, sId, eId) : b.arc(cId, eId, sId);
    b.constrain({ kind: 'tangent', a: this.start.line, b: arcId });
    b.deferImplied(sample.snap);
    this.start = null;
    return { commit: { kind: 'add', batch: b.build() } };
  }

  protected stepBack(): ToolResult {
    if (this.start) {
      this.start = null;
      return {};
    }
    return this.cancel();
  }

  preview(): SketchPreview {
    if (!this.start) return EMPTY_PREVIEW;
    const cur = this.pointer?.point ?? this.start.p;
    const geometry = tangentArc(this.start.p, this.start.dir, cur);
    const tangentGuide = { from: this.start.p, to: polar(this.start.p, 8, angleOf(this.start.dir)) };
    return previewArc(geometry?.arc ?? null, [tangentGuide], [this.start.p, cur]);
  }

  anchors(): readonly Anchor[] {
    return this.start ? [{ p: this.start.p, ref: null }] : [];
  }

  hint(): string {
    return this.start
      ? 'Click the arc end. The arc leaves the line tangentially. Esc steps back.'
      : 'Click the end of a line to start a tangent arc.';
  }

  stage(): string {
    return this.start ? 'End' : 'Start on a line end';
  }
}

/** The line that ends at a snapped point, and the unit direction the arc leaves it in. */
export function lineEndAt(
  sketch: ResolvedSketch,
  snap: SnapResult,
): { line: Id; dir: Vec2 } | null {
  if (snap.kind !== 'endpoint') return null;
  const pointId = snap.entityIds[0];
  if (!pointId) return null;
  for (const e of sketch.entities.values()) {
    if (e.kind !== 'line') continue;
    if (e.end !== pointId && e.start !== pointId) continue;
    const near = e.end === pointId ? sketch.points.get(e.start) : sketch.points.get(e.end);
    const here = sketch.points.get(pointId);
    if (!near || !here) continue;
    const d = sub(here, near);
    const len = Math.hypot(d.x, d.y);
    if (len < MIN_LENGTH) continue;
    return { line: e.id, dir: { x: d.x / len, y: d.y / len } };
  }
  return null;
}
