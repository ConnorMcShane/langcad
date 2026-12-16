/**
 * Trim: the tool that removes pieces of a line, arc or circle. The geometry is in ../edit/trim; this class takes the
 * pointer, and one drag gives one commit, so each action is one undo step.
 */
import type { Anchor } from '../snap/types';
import { curveIntersections, type Curve, type LineCurve } from '../geometry/curves';
import type { Vec2 } from '../geometry/vec2';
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
  /** The last cursor position: a drag is the path from here to the next sample, so a fast move skips nothing. */
  private last: Vec2 | null = null;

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
    this.last = sample.cursor;
    return {};
  }

  protected override move(sample: PointerSample): ToolResult {
    const from = this.last;
    this.last = sample.cursor;
    if (!this.sweeping) return {};
    const found = this.pathPicks(from ?? sample.cursor, sample.cursor);
    const hit = sample.hitEntity;
    if (hit && this.ctx.sketch().curveById.has(hit)) found.push({ entityId: hit, at: sample.cursor });
    for (const pick of found) {
      if (!this.picks.some((q) => q.entityId === pick.entityId && Math.hypot(q.at.x - pick.at.x, q.at.y - pick.at.y) < 1e-6)) {
        this.picks = [...this.picks, pick];
      }
    }
    return {};
  }

  /** Every curve the path from `from` to `to` crosses, picked at the crossing. A fast move crosses several curves at once. */
  private pathPicks(from: Vec2, to: Vec2): TrimPick[] {
    if (Math.hypot(to.x - from.x, to.y - from.y) < 1e-9) return [];
    const seg: LineCurve = { kind: 'line', a: from, b: to };
    const out: TrimPick[] = [];
    for (const [id, rc] of this.ctx.sketch().curveById) {
      for (const at of curveIntersections(seg, rc.curve)) out.push({ entityId: id, at });
    }
    return out;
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

  /** Only the pieces that will go are drawn, in the removal colour. The whole line under the pointer is not lit. */
  preview(): SketchPreview {
    const sketch = this.ctx.sketch();
    const removals: Curve[] = [];
    for (const p of this.picks) {
      const c = trimPiece(sketch, p.entityId, p.at);
      if (c) removals.push(c);
    }
    const hovered = this.pointer?.hitEntity ?? null;
    if (!this.sweeping && hovered && sketch.curveById.has(hovered)) {
      const c = trimPiece(sketch, hovered, this.pointer!.cursor);
      if (c) removals.push(c);
    }
    return { ...EMPTY_PREVIEW, removals };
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

