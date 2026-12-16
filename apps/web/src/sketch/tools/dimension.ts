/**
 * The Dimension tool. It adds a dimension to existing geometry: pick a point
 * pair, a line, a circle or an arc, then a second line for an angle. A click
 * places the dimension, which opens a value box at that place with the
 * measured value selected. Enter commits it as one constraint; Escape leaves
 * nothing behind. The choice of kind lives in dimension-choice.ts.
 */
import type { Curve } from '../geometry/curves';
import type { ResolvedSketch } from '../geometry/resolve';
import { dimensionGraphics, parseLiteral } from '../geometry/dimensions';
import { displayValue, formatMeasure, parseDimensionValue, type ValueUnit } from '../geometry/dimension-value';
import type { Vec2 } from '../geometry/vec2';
import type { Anchor } from '../snap/types';
import { NO_SIZE_SCOPE, SKETCH_ORIGIN_ID, readsNames, scopeNames, type SizeScope } from '@cad/document';
import type { Id, SketchBatch, SketchConstraint } from '../model/types';
import { BaseTool } from './base';
import { findEquivalentRelation } from './constraint-choice';
import {
  DIMENSION_NAMES,
  chooseDimension,
  constraintKindOf,
  measureUnit,
  unsupportedPairReason,
  type DimensionCandidate,
  type DimensionTarget,
  type PointTarget,
} from './dimension-choice';
import type { NumericFieldSpec, NumericHud } from './numeric';
import { EMPTY_PREVIEW, type PointerSample, type SketchPreview, type ToolContext, type ToolResult, type ValueBoxView } from './types';

interface Placed {
  readonly id: number;
  readonly at: Vec2;
  readonly candidate: DimensionCandidate;
  readonly text: string;
  readonly error: string | null;
  /** The dimension already on this geometry, when there is one: the box edits it instead of adding another. */
  readonly existingId: Id | null;
  /**
   * Converts between a radius and a diameter of one circle, which state one size:
   * 2 when the box shows a diameter for a stored radius, 0.5 for the reverse, else 1.
   */
  readonly sizeFactor: number;
}

/** The inner expression of a stored "(expr) / 2", or null when the stored value has another form. */
function halfOf(expr: string): string | null {
  const m = /^\((.*)\) \/ 2$/.exec(expr.trim());
  return m ? m[1]!.trim() : null;
}

/** How an inner expression shows in the value box: a plain literal as a number, anything else as typed. */
function typedText(inner: string, unit: ValueUnit): string {
  const lit = parseLiteral(inner);
  if (lit && lit.unit === unit) return formatMeasure(lit.value);
  return inner;
}

export class DimensionTool extends BaseTool {
  /** Ids of what has been picked, in order. Points, lines, circles and arcs. */
  private picks: Id[] = [];
  private placed: Placed | null = null;
  private placements = 0;

  constructor(ctx: ToolContext) {
    super('dimension', ctx);
  }

  protected fieldsFor(): readonly NumericFieldSpec[] {
    return [];
  }

  protected press(sample: PointerSample): ToolResult {
    if (this.placed) {
      // A click away from the value box cancels it, so nothing is left behind.
      this.reset();
      return {};
    }
    const sketch = this.ctx.sketch();
    // Two picks are complete: the next press places them.
    if (this.picks.length >= 2) return this.place(sample.point, sketch);
    // The sketch origin is picked by its snap, since it is not an entity.
    const hit = sample.hitEntity ? this.targetOf(sample.hitEntity, sketch) : sample.snap.kind === 'origin' ? this.targetOf(SKETCH_ORIGIN_ID, sketch) : null;
    if (this.picks.length === 0) {
      if (!hit) return { error: 'Pick a point, a line, a circle or an arc.' };
      this.picks = [hit.id];
      return { error: null };
    }
    const first = this.targetOf(this.picks[0]!, sketch);
    if (!first) {
      this.reset();
      return { error: 'That geometry is no longer in the sketch.' };
    }
    if (first.kind === 'point') {
      if (!hit) return { error: 'Pick a second point, or a line for the distance to it.' };
      if (hit.kind === 'point') {
        if (hit.id === first.id) return { error: 'Pick a different point.' };
        this.picks = [first.id, hit.id];
        return { error: null };
      }
      if (hit.kind !== 'line') return { error: unsupportedPairReason(first, hit) };
    }
    // A line second makes a pair: the angle or distance between two lines, or the distance from a point or a centre to the
    // line. A circle or an arc second, after a line, makes the distance from its centre to the line.
    const lineSecond = hit?.kind === 'line' && (first.kind !== 'line' || hit.id !== first.id);
    const curveSecond = (hit?.kind === 'circle' || hit?.kind === 'arc') && first.kind === 'line';
    if (hit && (lineSecond || curveSecond)) {
      // The check runs now, so a refused pair leaves the first pick in place with its reason.
      const r = chooseDimension([first, hit], this.pointer?.point ?? sample.point);
      if (!r.ok) return { error: r.error };
      this.picks = [first.id, hit.id];
      return { error: null };
    }
    // Any other press places the dimension for the picks made so far.
    return this.place(sample.point, sketch);
  }

  private place(at: Vec2, sketch: ResolvedSketch): ToolResult {
    const targets: DimensionTarget[] = [];
    for (const id of this.picks) {
      const t = this.targetOf(id, sketch);
      if (!t) {
        this.reset();
        return { error: 'That geometry is no longer in the sketch.' };
      }
      targets.push(t);
    }
    const r = chooseDimension(targets, at);
    if (!r.ok) return { error: r.error };
    this.placements++;
    const existing = findEquivalentRelation(this.ctx.constraints?.() ?? [], constraintKindOf(r.candidate, '0 mm'), sketch);
    const existingExpr = existing && 'value' in existing.constraint ? existing.constraint.value.expr : null;
    const unit = measureUnit(r.candidate);
    const existingKind = existing?.constraint.kind;
    const sizeFactor =
      existingKind === 'radius' && r.candidate.kind === 'diameter' ? 2 : existingKind === 'diameter' && r.candidate.kind === 'radius' ? 0.5 : 1;
    const shown = existingExpr !== null ? displayValue(existingExpr, unit, this.scope()) : null;
    // A stored diameter kept as "(expr) / 2" comes back as the expression the user typed, not as a converted number.
    const typed = existingExpr !== null && sizeFactor === 2 ? halfOf(existingExpr) : null;
    // A size that reads a name is opened as its expression, so it can be read and edited as typed.
    const named = existingExpr !== null && readsNames(existingExpr) && sizeFactor === 1;
    this.placed = {
      id: this.placements,
      at,
      candidate: r.candidate,
      text: typed !== null ? typedText(typed, unit) : named ? existingExpr : formatMeasure(shown !== null ? shown * sizeFactor : r.candidate.measure),
      error: null,
      existingId: existing?.id ?? null,
      sizeFactor,
    };
    return { error: null };
  }

  protected override value(text: string): ToolResult {
    const p = this.placed;
    if (!p) return {};
    if (p.existingId && text.trim() === p.text.trim()) {
      // Left as it was: nothing is parsed or stored, so no undo step is made.
      this.reset();
      return {};
    }
    const parsed = parseDimensionValue(text, measureUnit(p.candidate), this.scope());
    if (!parsed.ok) {
      this.placed = { ...p, error: parsed.error };
      return { error: parsed.error };
    }
    if (p.existingId) {
      // The geometry already has this dimension: it is edited, and no second one is added.
      this.reset();
      // The stored size is in the existing dimension's kind: a typed diameter for a radius is halved.
      // The stored size is the typed expression converted: a typed diameter for a stored radius is "(d) / 2",
      // a typed radius for a stored diameter is "(r) * 2". The expression is kept, so no rounding enters the value.
      const expr = p.sizeFactor === 1 ? parsed.expr : p.sizeFactor === 2 ? `(${parsed.expr}) / 2` : `(${parsed.expr}) * 2`;
      const stored = this.ctx.constraints?.().find((c) => c.id === p.existingId);
      if (stored && 'value' in stored.constraint && stored.constraint.value.expr === expr) return {};
      return { commit: { kind: 'edit', id: p.existingId, expr }, error: null };
    }
    const constraint: SketchConstraint = {
      id: this.ctx.ids.next('d'),
      enabled: true,
      constraint: constraintKindOf(p.candidate, parsed.expr),
    };
    const batch: SketchBatch = { entities: [], constraints: [constraint], deferred: [] };
    this.reset();
    return { commit: { kind: 'add', batch }, error: null };
  }

  /** Escape with a value box open drops the placement. With picks, it clears them. With nothing picked, it leaves the tool. */
  protected stepBack(): ToolResult {
    if (this.placed) {
      this.reset();
      return {};
    }
    if (this.picks.length > 0) {
      this.picks = [];
      return {};
    }
    return this.cancel();
  }

  private reset(): void {
    this.picks = [];
    this.placed = null;
  }

  /** The named values a size may read, from the sketch host. */
  private scope(): SizeScope {
    return this.ctx.sizeScope?.() ?? NO_SIZE_SCOPE;
  }

  /** The kind the picks make with the pointer where it is, or null when the picks are incomplete. */
  private candidateAt(pointer: Vec2 | null): DimensionCandidate | null {
    if (!pointer) return null;
    const sketch = this.ctx.sketch();
    const targets: DimensionTarget[] = [];
    for (const id of this.picks) {
      const t = this.targetOf(id, sketch);
      if (!t) return null;
      targets.push(t);
    }
    if (targets.length === 0) return null;
    if (targets.length === 1 && targets[0]!.kind === 'point') return null;
    const r = chooseDimension(targets, pointer);
    return r.ok ? r.candidate : null;
  }

  override hud(): NumericHud | null {
    if (this.placed) return null;
    const c = this.candidateAt(this.pointer?.point ?? null);
    if (!c) return null;
    const unit = measureUnit(c) === 'deg' ? '°' : 'mm';
    return {
      fields: [{ label: DIMENSION_NAMES[c.kind], unit, text: '', active: false, value: null, measured: c.measure }],
      error: null,
    };
  }

  valueBox(): ValueBoxView | null {
    const p = this.placed;
    if (!p) return null;
    return { id: p.id, at: p.at, text: p.text, unit: measureUnit(p.candidate), what: DIMENSION_NAMES[p.candidate.kind], error: p.error, names: scopeNames(this.scope()) };
  }

  preview(): SketchPreview {
    const sketch = this.ctx.sketch();
    const hovered = this.pointer?.hitEntity ?? null;
    const highlights = [...this.picks];
    if (hovered && !highlights.includes(hovered)) highlights.push(hovered);
    const candidate = this.placed ? this.placed.candidate : this.candidateAt(this.pointer?.point ?? null);
    let curves: Curve[] = [];
    if (candidate) {
      // The preview draws the dimension where the label will sit, so it matches what is stored.
      const graphics = dimensionGraphics(sketch, [{ id: 'preview', enabled: true, constraint: constraintKindOf(candidate, '0 mm') }]);
      curves = graphics.flatMap((g) => g.lines.flatMap((line) => line.slice(0, -1).map((a, i): Curve => ({ kind: 'line', a, b: line[i + 1]! }))));
    }
    const points: Vec2[] = [];
    for (const id of this.picks) {
      const t = this.targetOf(id, sketch);
      if (t?.kind === 'point') points.push(t.at);
    }
    return { ...EMPTY_PREVIEW, curves, points, highlights, highlight: hovered };
  }

  anchors(): readonly Anchor[] {
    return [];
  }

  hint(): string {
    if (this.placed) return 'Type a value and press Enter. Esc cancels.';
    if (this.picks.length === 0) return 'Pick a point, a line, a circle or an arc. Pick two points for the distance between them.';
    const first = this.picks.length === 1 ? this.firstKind() : null;
    if (first === 'point') return 'Pick a second point, or a line for the distance from the point to it.';
    if (first === 'line') return 'Click to place the length, or pick a second line for the angle or the distance between them.';
    const c = this.candidateAt(this.pointer?.point ?? null);
    if (c) return `Click to place the ${DIMENSION_NAMES[c.kind].toLowerCase()}. Where you click sets horizontal, vertical or aligned.`;
    return 'Click to place the dimension.';
  }

  /** What the next click does, in words. A click after one point asks for the second point, not for a placement. */
  stage(): string {
    if (this.placed) return 'Enter value';
    if (this.picks.length === 0) return 'Pick geometry';
    const first = this.picks.length === 1 ? this.firstKind() : null;
    if (first === 'point') return 'Pick a second point or a line';
    if (first === 'line') return 'Click to place the length';
    if (first === 'curve') return 'Click to place the size';
    const c = this.candidateAt(this.pointer?.point ?? null);
    return c ? `Click to place the ${DIMENSION_NAMES[c.kind].toLowerCase()}` : 'Click to place the dimension';
  }

  /** The kind of the first pick, when the sketch still has it. */
  private firstKind(): 'point' | 'line' | 'curve' | null {
    const t = this.targetOf(this.picks[0]!, this.ctx.sketch());
    if (!t) return null;
    return t.kind === 'point' ? 'point' : t.kind === 'line' ? 'line' : 'curve';
  }

  /** What an entity means to the tool: a point, a line, a circle or an arc, or null when it is not one of those. */
  private targetOf(id: Id, sketch: ResolvedSketch): (DimensionTarget & { readonly id: Id }) | null {
    if (id === SKETCH_ORIGIN_ID) {
      // The origin is a point at (0, 0) that the schema names by its reserved id.
      return { kind: 'point', id, ref: { entity: SKETCH_ORIGIN_ID, point: 'self' }, at: { x: 0, y: 0 } };
    }
    const e = sketch.entities.get(id);
    if (!e) return null;
    if (e.kind === 'point') {
      const at = sketch.points.get(id);
      if (!at) return null;
      const point: PointTarget = { kind: 'point', ref: { entity: id, point: 'self' }, at };
      return { ...point, id };
    }
    if (e.kind === 'line') {
      const a = sketch.points.get(e.start);
      const b = sketch.points.get(e.end);
      if (!a || !b) return null;
      return {
        kind: 'line',
        id,
        start: { kind: 'point', ref: { entity: id, point: 'start' }, at: a },
        end: { kind: 'point', ref: { entity: id, point: 'end' }, at: b },
      };
    }
    if (e.kind === 'circle' || e.kind === 'arc') {
      const rc = sketch.curveById.get(id);
      if (!rc || (rc.curve.kind !== 'circle' && rc.curve.kind !== 'arc')) return null;
      return { kind: e.kind, id, radius: rc.curve.r, centre: rc.curve.c };
    }
    return null;
  }
}
