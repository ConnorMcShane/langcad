/**
 * Extend: the tool that lengthens the end of a line or arc to the next curve it meets. The geometry is in ../edit/extend;
 * one click gives one commit, so each action is one undo step.
 */
import type { Anchor } from '../snap/types';
import type { SketchEntity } from '../model/types';
import { extendPreview, planExtend } from '../edit/extend';
import type { EditModel } from '../edit/rebuild';
import { BaseTool } from './base';
import type { NumericFieldSpec } from './numeric';
import { EMPTY_PREVIEW, type PointerSample, type SketchPreview, type ToolContext, type ToolResult } from './types';

/** The sketch as the edit planners read it: every entity, and every constraint. */
function modelOf(ctx: ToolContext): EditModel {
  const sketch = ctx.sketch();
  const entities: SketchEntity[] = [...sketch.entities.values()];
  return { entities, constraints: ctx.constraints?.() ?? [] };
}

export class ExtendTool extends BaseTool {
  constructor(ctx: ToolContext) {
    super('extend', ctx);
  }

  protected fieldsFor(): readonly NumericFieldSpec[] {
    return [];
  }

  protected press(sample: PointerSample): ToolResult {
    const id = sample.hitEntity;
    if (!id) return { error: 'Point near the end of a line or arc to extend it.' };
    const result = planExtend(this.ctx.sketch(), modelOf(this.ctx), id, sample.cursor, this.ctx.ids);
    if ('error' in result) return { error: result.error };
    return { commit: { kind: 'replace', edit: result, label: 'Extend' }, error: null };
  }

  protected stepBack(): ToolResult {
    return this.cancel();
  }

  preview(): SketchPreview {
    const id = this.pointer?.hitEntity ?? null;
    if (!id || !this.pointer) return EMPTY_PREVIEW;
    const p = extendPreview(this.ctx.sketch(), id, this.pointer.cursor);
    if (!p) return { ...EMPTY_PREVIEW, highlights: [id] };
    return { ...EMPTY_PREVIEW, curves: [p.piece], points: [p.hit], highlights: [id] };
  }

  anchors(): readonly Anchor[] {
    return [];
  }

  hint(): string {
    return 'Click near the end of a line or arc to extend it to the next curve. Esc leaves Extend.';
  }

  stage(): string {
    return 'Extend';
  }
}
