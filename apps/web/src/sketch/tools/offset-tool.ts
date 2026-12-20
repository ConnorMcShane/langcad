/**
 * Offset: click a line, or an arc or a line of a closed outline, move the pointer to the side, type a distance (a number,
 * a name or a formula) and press Enter. A closed outline is offset as a whole: inside when the pointer is inside it,
 * outside otherwise. One offset relation holds the copies and their one distance (ADR-013).
 * The geometry is in ../edit/offset; this class takes the pointer and the typed distance.
 */
import type { Anchor } from '../snap/types';
import { NO_SIZE_SCOPE } from '@cad/document';
import type { Vec2 } from '../geometry/vec2';
import type { Id, SketchEntity } from '../model/types';
import { planOffset } from '../edit/offset';
import { BaseTool } from './base';
import { lengthField, readLength } from './length-field';
import type { NumericFieldSpec } from './numeric';
import { EMPTY_PREVIEW, type PointerSample, type SketchPreview, type ToolContext, type ToolResult } from './types';

export class OffsetTool extends BaseTool {
  private pick: Id | null = null;
  private cursor: Vec2 | null = null;

  constructor(ctx: ToolContext) {
    super('offset', ctx);
  }

  private scope() {
    return this.ctx.sizeScope?.() ?? NO_SIZE_SCOPE;
  }

  private entities(): SketchEntity[] {
    return [...this.ctx.sketch().entities.values()];
  }

  protected fieldsFor(): readonly NumericFieldSpec[] {
    return this.pick === null ? [] : [lengthField('Distance', () => this.scope())];
  }

  protected override move(sample: PointerSample): ToolResult {
    this.cursor = sample.cursor;
    return {};
  }

  protected override press(sample: PointerSample): ToolResult {
    const id = sample.hitEntity;
    const e = id ? this.ctx.sketch().entities.get(id) : undefined;
    if (!id || !e || (e.kind !== 'line' && e.kind !== 'projectedEdge' && e.kind !== 'arc' && e.kind !== 'circle')) return { error: 'Click a line, an arc, a circle or a copied edge to offset. A closed outline is offset as a whole.' };
    this.pick = id;
    this.cursor = sample.cursor;
    return { error: null };
  }

  protected override measured(): readonly (number | null)[] {
    if (this.pick === null || this.cursor === null) return [null];
    const sketch = this.ctx.sketch();
    const e = sketch.entities.get(this.pick);
    if (!e) return [null];
    if (e.kind === 'line' || e.kind === 'projectedEdge') {
      const s = sketch.points.get(e.start);
      const t = sketch.points.get(e.end);
      if (!s || !t) return [null];
      const l = Math.hypot(t.x - s.x, t.y - s.y);
      if (l < 1e-6) return [null];
      return [Math.abs((this.cursor.x - s.x) * -(t.y - s.y) + (this.cursor.y - s.y) * (t.x - s.x)) / l];
    }
    if (e.kind === 'circle') {
      const c = sketch.points.get(e.center);
      if (!c) return [null];
      return [Math.abs(Math.hypot(this.cursor.x - c.x, this.cursor.y - c.y) - e.radius)];
    }
    if (e.kind === 'arc') {
      const c = sketch.points.get(e.center);
      const s = sketch.points.get(e.start);
      if (!c || !s) return [null];
      return [Math.abs(Math.hypot(this.cursor.x - c.x, this.cursor.y - c.y) - Math.hypot(s.x - c.x, s.y - c.y))];
    }
    return [null];
  }

  protected override enter(): ToolResult {
    if (this.pick === null) return { error: 'Click a line or an arc first. Then move to the side and type the distance.' };
    const text = this.typedText(0);
    if (text.trim() === '') return { error: 'Type the distance in mm, a name or a formula, then press Enter.' };
    const r = readLength(text, this.scope());
    if (!r.ok) return { error: r.message };
    const result = planOffset({
      sketch: this.ctx.sketch(),
      entities: this.entities(),
      constraints: this.ctx.constraints?.() ?? [],
      pick: this.pick,
      pointer: this.cursor ?? { x: 0, y: 0 },
      expr: r.expr,
      mm: r.value,
      ids: this.ctx.ids,
    });
    if ('error' in result) return { error: result.error };
    this.pick = null;
    this.cursor = null;
    this.resetEntry();
    return { commit: { kind: 'replace', edit: result.edit, label: 'Offset' }, error: null };
  }

  protected override stepBack(): ToolResult {
    if (this.pick !== null) {
      this.pick = null;
      return {};
    }
    return this.cancel();
  }

  override preview(): SketchPreview {
    if (this.pick === null || this.cursor === null) return EMPTY_PREVIEW;
    const text = this.typedText(0);
    if (text.trim() === '') return EMPTY_PREVIEW;
    const r = readLength(text, this.scope());
    if (!r.ok) return EMPTY_PREVIEW;
    const result = planOffset({
      sketch: this.ctx.sketch(),
      entities: this.entities(),
      constraints: this.ctx.constraints?.() ?? [],
      pick: this.pick,
      pointer: this.cursor,
      expr: r.expr,
      mm: r.value,
      ids: { next: (prefix: string) => `preview-${prefix}` },
    });
    if ('error' in result) return EMPTY_PREVIEW;
    return { ...EMPTY_PREVIEW, curves: [...result.curves] };
  }

  override anchors(): readonly Anchor[] {
    return [];
  }

  override hint(): string {
    if (this.pick === null) return 'Click a line, copied body edge, arc or circle to offset. A closed outline is offset as a whole.';
    return 'Move to the side you want, type the distance (a number, a name or a formula), and press Enter.';
  }

  override stage(): string {
    return this.pick === null ? 'Pick a line or an arc' : 'Distance';
  }
}
