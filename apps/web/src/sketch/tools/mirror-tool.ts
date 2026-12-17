/**
 * Mirror (Shift+M): click the geometry to copy (points, lines, circles, arcs), each click toggling it; press Enter; then click
 * the line to mirror about. The copies are made at once, related to their originals about that line. Escape steps back:
 * from the axis to the picks, from the picks it cancels. The geometry is in ../edit/mirror; this class takes the pointer.
 */
import type { Anchor } from '../snap/types';
import type { Vec2 } from '../geometry/vec2';
import type { Id, SketchEntity } from '../model/types';
import { planMirror } from '../edit/mirror';
import { BaseTool } from './base';
import type { NumericFieldSpec } from './numeric';
import { EMPTY_PREVIEW, type PointerSample, type SketchPreview, type ToolContext, type ToolResult } from './types';

export class MirrorTool extends BaseTool {
  private picks: Id[] = [];
  private axisStage = false;
  private cursor: Vec2 | null = null;
  private hover: Id | null = null;

  constructor(ctx: ToolContext) {
    super('mirror', ctx);
  }

  private entities(): SketchEntity[] {
    return [...this.ctx.sketch().entities.values()];
  }

  protected fieldsFor(): readonly NumericFieldSpec[] {
    return [];
  }

  protected override move(sample: PointerSample): ToolResult {
    this.cursor = sample.cursor;
    this.hover = sample.hitEntity ?? null;
    return {};
  }

  protected press(sample: PointerSample): ToolResult {
    const id = sample.hitEntity;
    if (!this.axisStage) {
      if (!id) return { error: 'Click the geometry to mirror. Press Enter when all of it is picked.' };
      if (!this.ctx.sketch().entities.has(id)) return { error: 'Click the geometry to mirror.' };
      this.picks = this.picks.includes(id) ? this.picks.filter((x) => x !== id) : [...this.picks, id];
      return { error: null };
    }
    if (!id) return { error: 'Click the line to mirror about.' };
    const result = planMirror({ sketch: this.ctx.sketch(), entities: this.entities(), constraints: this.ctx.constraints?.() ?? [], picks: this.picks, axis: id, ids: this.ctx.ids });
    if ('error' in result) return { error: result.error };
    this.picks = [];
    this.axisStage = false;
    this.hover = null;
    return { commit: { kind: 'add', batch: result.batch }, error: null };
  }

  protected override enter(): ToolResult {
    if (this.axisStage) return { error: 'Click the line to mirror about.' };
    if (this.picks.length === 0) return { error: 'Click the geometry to mirror first, then press Enter.' };
    this.axisStage = true;
    return { error: null };
  }

  protected override stepBack(): ToolResult {
    if (this.axisStage) {
      this.axisStage = false;
      return {};
    }
    if (this.picks.length > 0) {
      this.picks = [];
      return {};
    }
    return this.cancel();
  }

  override preview(): SketchPreview {
    const highlights = this.picks;
    if (!this.axisStage || this.hover === null || this.cursor === null) return { ...EMPTY_PREVIEW, highlights };
    const result = planMirror({
      sketch: this.ctx.sketch(),
      entities: this.entities(),
      constraints: this.ctx.constraints?.() ?? [],
      picks: this.picks,
      axis: this.hover,
      ids: { next: (prefix: string) => `preview-${prefix}` },
    });
    if ('error' in result) return { ...EMPTY_PREVIEW, highlights };
    return { ...EMPTY_PREVIEW, curves: [...result.curves], points: [...result.points], highlights };
  }

  override anchors(): readonly Anchor[] {
    return [];
  }

  override hint(): string {
    if (this.axisStage) return 'Click the line to mirror about. Escape goes back to the picks.';
    if (this.picks.length === 0) return 'Click the geometry to mirror, then press Enter.';
    return `${this.picks.length} picked. Click more, or press Enter and then the line to mirror about.`;
  }

  override stage(): string {
    return this.axisStage ? 'Mirror line' : 'Pick geometry';
  }
}
