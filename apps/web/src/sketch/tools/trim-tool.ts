/**
 * Trim: the tool that removes pieces of a line, arc or circle. The geometry is in ../edit/trim; this class takes the
 * pointer, and one drag gives one commit, so each action is one undo step.
 */
import type { Anchor } from '../snap/types';
import type { Curve } from '../geometry/curves';
import { planTrim, trimPiece, type TrimPick } from '../edit/trim';
import type { EditModel } from '../edit/rebuild';
import type { SketchEntity } from '../model/types';
import { BaseTool } from './base';
import type { NumericFieldSpec } from './numeric';
import { EMPTY_PREVIEW, type PointerSample, type SketchPreview, type ToolContext, type ToolResult } from './types';

/** The sketch as the edit planners read it: every entity, and every constraint. */
function modelOf(ctx: ToolContext): EditModel {
  const sketch = ctx.sketch();
  const entities: SketchEntity[] = [...sketch.entities.values()];
  return { entities, constraints: ctx.constraints?.() ?? [] };
}

export class TrimTool extends BaseTool {
  /** The pieces picked during the current drag. One drag is one commit. */
  private picks: TrimPick[] = [];
  private sweeping = false;

  constructor(ctx: ToolContext) {
    super('trim', ctx);
  }

  protected fieldsFor(): readonly NumericFieldSpec[] {
    return [];
  }

  protected press(sample: PointerSample): ToolResult {
    const id = sample.hitEntity;
    if (!id) return { error: 'Point at a line, arc or circle to trim it.' };
    if (!this.ctx.sketch().curveById.has(id)) return { error: 'Trim cuts lines, arcs and circles. Pick one of those.' };
    this.sweeping = true;
    this.picks = [{ entityId: id, at: sample.cursor }];
    return {};
  }

  protected override move(sample: PointerSample): ToolResult {
    if (!this.sweeping) return {};
    const id = sample.hitEntity;
    if (id && this.ctx.sketch().curveById.has(id)) this.picks = [...this.picks, { entityId: id, at: sample.cursor }];
    return {};
  }

  protected override release(_sample: PointerSample): ToolResult {
    if (!this.sweeping) return {};
    this.sweeping = false;
    const picks = this.picks;
    this.picks = [];
    const result = planTrim(this.ctx.sketch(), modelOf(this.ctx), picks, this.ctx.ids);
    if ('error' in result) return { error: result.error };
    return { commit: { kind: 'replace', edit: result, label: 'Trim' }, error: null };
  }

  protected stepBack(): ToolResult {
    if (this.sweeping || this.picks.length > 0) {
      this.sweeping = false;
      this.picks = [];
      return {};
    }
    return this.cancel();
  }

  preview(): SketchPreview {
    const sketch = this.ctx.sketch();
    const curves: Curve[] = [];
    for (const p of this.picks) {
      const c = trimPiece(sketch, p.entityId, p.at);
      if (c) curves.push(c);
    }
    const hovered = this.pointer?.hitEntity ?? null;
    if (!this.sweeping && hovered && sketch.curveById.has(hovered)) {
      const c = trimPiece(sketch, hovered, this.pointer!.cursor);
      if (c) curves.push(c);
    }
    return { ...EMPTY_PREVIEW, curves, highlights: hovered ? [hovered] : [] };
  }

  anchors(): readonly Anchor[] {
    return [];
  }

  hint(): string {
    return this.sweeping
      ? 'Drag across the pieces to remove them. Release to trim.'
      : 'Click a piece to remove it, or drag across several. Esc leaves Trim.';
  }

  stage(): string {
    return 'Trim';
  }
}

