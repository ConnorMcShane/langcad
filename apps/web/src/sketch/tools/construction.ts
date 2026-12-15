/** Construction toggle: click a sketch entity to switch it between geometry and construction. */
import type { Anchor } from '../snap/types';
import { BaseTool } from './base';
import type { NumericFieldSpec } from './numeric';
import { EMPTY_PREVIEW, type PointerSample, type SketchPreview, type ToolContext, type ToolResult } from './types';

export class ConstructionTool extends BaseTool {
  constructor(ctx: ToolContext) {
    super('construction', ctx);
  }

  protected fieldsFor(): readonly NumericFieldSpec[] {
    return [];
  }

  protected press(sample: PointerSample): ToolResult {
    const id = sample.hitEntity;
    if (!id) return { error: 'Click a sketch entity to toggle its construction state.' };
    const entity = this.ctx.sketch().entities.get(id);
    if (!entity) return { error: 'That entity is no longer in the sketch.' };
    const current = entity.construction === true;
    return { commit: { kind: 'construction', ids: [id], value: !current } };
  }

  protected stepBack(): ToolResult {
    return this.cancel();
  }

  preview(): SketchPreview {
    return { ...EMPTY_PREVIEW, highlight: this.pointer?.hitEntity ?? null };
  }

  anchors(): readonly Anchor[] {
    return [];
  }

  hint(): string {
    return 'Click geometry to switch it between construction and normal. Esc finishes.';
  }

  stage(): string {
    return 'Toggle construction';
  }
}
