/**
 * A constraint tool: one of the eleven relations. The user presses the method
 * and then picks the geometry, or selects the geometry and then presses the
 * method (the selection is applied as the picks). Each complete set of picks
 * adds one constraint as one host ticket, so it is one undo step. The tool stays
 * armed for the next set until Escape. The rules are in constraint-choice.ts.
 */
import type { SketchConstraint } from '../model/types';
import { BaseTool } from './base';
import {
  acceptFor,
  buildConstraint,
  contradictionFor,
  findSameRelation,
  isRepeat,
  methodName,
  pickCount,
  pickEntity,
  physicalSelKey,
  pickFromEntity,
  promptFor,
  refusalFor,
  selfRefusal,
  type ConstraintMethod,
  type Pick,
} from './constraint-choice';
import type { NumericFieldSpec } from './numeric';
import { EMPTY_PREVIEW, type PointerSample, type SketchPreview, type ToolContext, type ToolResult } from './types';
import type { Anchor } from '../snap/types';

export class ConstraintTool extends BaseTool {
  private picks: Pick[] = [];

  constructor(
    private readonly method: ConstraintMethod,
    ctx: ToolContext,
  ) {
    super(method, ctx);
  }

  protected fieldsFor(): readonly NumericFieldSpec[] {
    return [];
  }

  protected press(sample: PointerSample): ToolResult {
    const sketch = this.ctx.sketch();
    const hit = sample.hitEntity ? sketch.entities.get(sample.hitEntity) : undefined;
    const accept = acceptFor(this.method, this.picks);
    // A circle's edge is not a point of the circle. Only its centre is, and a click near the centre means the centre.
    if (hit?.kind === 'circle' && accept.point && !accept.curve && !accept.line) {
      const centre = sketch.points.get(hit.center);
      const r = hit.radius;
      if (!centre || Math.hypot(sample.point.x - centre.x, sample.point.y - centre.y) > r / 4) {
        return { error: 'Point on a circle is not available yet.' };
      }
    }
    const pick = hit ? pickFromEntity(hit, sketch, accept, sample.point, true) : null;
    if (!pick) return { error: refusalFor(this.method, this.picks) };
    return this.add(pick);
  }

  /**
   * Applies the selection as picks, in order, when the method is chosen with
   * geometry already selected. Only as many as the method takes are used. Entities
   * that cannot be picked for this step are refused with the usual reason.
   */
  preselect(ids: readonly string[]): ToolResult {
    const sketch = this.ctx.sketch();
    let result: ToolResult = {};
    for (const id of ids) {
      // Stops at the first complete set: the rest of the selection is not used.
      if (result.commit || this.picks.length >= pickCount(this.method)) break;
      const entity = sketch.entities.get(id);
      if (!entity) continue;
      // Selection is exact: a line end is not taken unless the step asks for points and the line is not accepted.
      const pick = pickFromEntity(entity, sketch, acceptFor(this.method, this.picks), null, false);
      if (!pick) return { error: refusalFor(this.method, this.picks) };
      result = this.add(pick);
      if (result.error) return result;
    }
    return result;
  }

  private add(pick: Pick): ToolResult {
    if (isRepeat(this.picks, pick)) return { error: 'That is already picked. Pick something else.' };
    const next = [...this.picks, pick];
    if (next.length < pickCount(this.method)) {
      this.picks = next;
      return { error: null };
    }
    this.picks = [];
    const self = selfRefusal(this.method, next, this.ctx.sketch());
    if (self) return { error: self };
    const constraint = buildConstraint(this.method, next);
    if (!constraint) return { error: refusalFor(this.method, next) };
    const contradiction = contradictionFor(constraint, this.ctx.constraints?.() ?? []);
    if (contradiction) return { error: contradiction };
    if (findSameRelation(this.ctx.constraints?.() ?? [], constraint, physicalSelKey(this.ctx.sketch()))) {
      return { error: `${methodName(this.method)} is already on this geometry.` };
    }
    const c: SketchConstraint = { id: this.ctx.ids.next('c'), enabled: true, constraint };
    return { commit: { kind: 'add', batch: { entities: [], constraints: [c], deferred: [] } }, error: null };
  }

  protected stepBack(): ToolResult {
    if (this.picks.length > 0) {
      this.picks = [];
      return {};
    }
    return this.cancel();
  }

  preview(): SketchPreview {
    const sketch = this.ctx.sketch();
    const hit = this.pointer?.hitEntity ? sketch.entities.get(this.pointer.hitEntity) : undefined;
    // Only a valid next pick is highlighted under the pointer. The picks made so far stay highlighted.
    const valid = hit && this.pointer ? pickFromEntity(hit, sketch, acceptFor(this.method, this.picks), this.pointer.point, true) : null;
    const hoverOk = !!hit && !!valid && !isRepeat(this.picks, valid);
    const highlights = [...this.picks.map(pickEntity), ...(hoverOk && hit ? [hit.id] : [])];
    return { ...EMPTY_PREVIEW, highlights };
  }

  anchors(): readonly Anchor[] {
    return [];
  }

  hint(): string {
    return promptFor(this.method, this.picks);
  }

  stage(): string {
    return `${methodName(this.method)}, pick ${this.picks.length + 1} of ${pickCount(this.method)}`;
  }
}

