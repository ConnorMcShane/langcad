/**
 * Offset: click a line, move the pointer to the side, type a distance (a number, a name or a formula) and press Enter.
 * The new line stays parallel to the original at that distance: one size, which the user can edit afterwards.
 * The geometry is in ../edit/offset; this class takes the pointer and the typed distance.
 */
import type { Anchor } from '../snap/types';
import { NO_SIZE_SCOPE } from '@cad/document';
import type { Curve } from '../geometry/curves';
import type { Vec2 } from '../geometry/vec2';
import { planLineOffset, offsetEnds } from '../edit/offset';
import { BaseTool } from './base';
import { lengthField, readLength } from './length-field';
import type { NumericFieldSpec } from './numeric';
import { EMPTY_PREVIEW, type PointerSample, type SketchPreview, type ToolContext, type ToolResult } from './types';
import type { Id } from '../model/types';

export class OffsetTool extends BaseTool {
  private lineId: Id | null = null;
  private cursor: Vec2 | null = null;

  constructor(ctx: ToolContext) {
    super('offset', ctx);
  }

  private scope() {
    return this.ctx.sizeScope?.() ?? NO_SIZE_SCOPE;
  }

  protected override fieldsFor(): readonly NumericFieldSpec[] {
    return this.lineId === null ? [] : [lengthField('Distance', () => this.scope())];
  }

  protected override move(sample: PointerSample): ToolResult {
    this.cursor = sample.cursor;
    return {};
  }

  protected override press(sample: PointerSample): ToolResult {
    const id = sample.hitEntity;
    const e = id ? this.ctx.sketch().entities.get(id) : undefined;
    if (!id || !e || e.kind !== 'line') return { error: 'Click a line to offset. Offset works on lines.' };
    this.lineId = id;
    this.cursor = sample.cursor;
    return { error: null };
  }

  protected override measured(): readonly (number | null)[] {
    if (this.lineId === null || this.cursor === null) return [null];
    const sketch = this.ctx.sketch();
    const line = sketch.entities.get(this.lineId);
    if (!line || line.kind !== 'line') return [null];
    const s = sketch.points.get(line.start);
    const e = sketch.points.get(line.end);
    if (!s || !e) return [null];
    const len = Math.hypot(e.x - s.x, e.y - s.y);
    if (len < 1e-6) return [null];
    return [Math.abs((this.cursor.x - s.x) * -(e.y - s.y) + (this.cursor.y - s.y) * (e.x - s.x)) / len];
  }

  protected override enter(): ToolResult {
    if (this.lineId === null) return { error: 'Click a line first. Then move to the side and type the distance.' };
    const text = this.typedText(0);
    if (text.trim() === '') return { error: 'Type the distance in mm, a name or a formula, then press Enter.' };
    const r = readLength(text, this.scope());
    if (!r.ok) return { error: r.message };
    const result = planLineOffset(this.ctx.sketch(), this.lineId, this.cursor ?? { x: 0, y: 0 }, r.expr, r.value, this.ctx.ids);
    if ('error' in result) return { error: result.error };
    this.lineId = null;
    this.cursor = null;
    this.resetEntry();
    return { commit: { kind: 'replace', edit: result, label: 'Offset' }, error: null };
  }

  protected override stepBack(): ToolResult {
    if (this.lineId !== null) {
      this.lineId = null;
      return {};
    }
    return this.cancel();
  }

  override preview(): SketchPreview {
    if (this.lineId === null || this.cursor === null) return EMPTY_PREVIEW;
    const text = this.typedText(0);
    const r = text.trim() === '' ? null : readLength(text, this.scope());
    if (!r || !r.ok) return EMPTY_PREVIEW;
    const ends = offsetEnds(this.ctx.sketch(), this.lineId, this.cursor, r.value);
    if (!ends) return EMPTY_PREVIEW;
    const curves: Curve[] = [{ kind: 'line', a: ends.a, b: ends.b }];
    return { ...EMPTY_PREVIEW, curves };
  }

  override anchors(): readonly Anchor[] {
    return [];
  }

  override hint(): string {
    if (this.lineId === null) return 'Click a line to offset.';
    return 'Move to the side you want, type the distance (a number, a name or a formula), and press Enter.';
  }

  override stage(): string {
    return this.lineId === null ? 'Pick a line' : 'Distance';
  }
}
