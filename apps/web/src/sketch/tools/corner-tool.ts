/**
 * Fillet and chamfer: round or cut the corner where two lines meet. A click on a corner picks it, or two clicks on two
 * lines pick the corner where they meet. Enter commits every picked corner with one typed size, as one undo step.
 * The geometry is in ../edit/corner; this class takes the pointer and the typed size.
 */
import type { Anchor } from '../snap/types';
import { NO_SIZE_SCOPE } from '@cad/document';
import type { Curve } from '../geometry/curves';
import type { Vec2 } from '../geometry/vec2';
import { dist } from '../geometry/vec2';
import type { SketchEntity } from '../model/types';
import { cornerCut, cornerShape, planCorners, type CornerKind, type CornerPick, type CornerSize } from '../edit/corner';
import type { EditModel } from '../edit/rebuild';
import { BaseTool } from './base';
import type { NumericFieldSpec } from './numeric';
import { lengthField, readLength } from './length-field';
import { EMPTY_PREVIEW, type PointerSample, type SketchPreview, type ToolContext, type ToolResult } from './types';

/** How close a click must be to a corner, in mm, to pick it. */
const CORNER_TOLERANCE = 1.5;

function modelOf(ctx: ToolContext): EditModel {
  const sketch = ctx.sketch();
  const entities: SketchEntity[] = [...sketch.entities.values()];
  return { entities, constraints: ctx.constraints?.() ?? [] };
}

export class CornerTool extends BaseTool {
  private picks: CornerPick[] = [];
  /** The first line picked by two clicks on lines, waiting for the second. */
  private firstLine: string | null = null;

  constructor(ctx: ToolContext, private readonly corner: CornerKind) {
    super(corner, ctx);
  }

  protected fieldsFor(): readonly NumericFieldSpec[] {
    return [lengthField(this.corner === 'fillet' ? 'Radius' : 'Distance', () => this.ctx.sizeScope?.() ?? NO_SIZE_SCOPE)];
  }

  /** The two lines that end at the point under the cursor, when exactly two do. */
  private linesAt(at: Vec2): { a: string; b: string } | 'many' | null {
    const sketch = this.ctx.sketch();
    const ends: string[] = [];
    for (const e of sketch.entities.values()) {
      if (e.kind !== 'line') continue;
      for (const pid of [e.start, e.end]) {
        const p = sketch.points.get(pid);
        if (p && dist(p, at) <= CORNER_TOLERANCE) ends.push(e.id);
      }
    }
    const unique = [...new Set(ends)];
    if (unique.length === 0) return null;
    if (unique.length === 2) return { a: unique[0]!, b: unique[1]! };
    return 'many';
  }

  protected press(sample: PointerSample): ToolResult {
    const corner = this.linesAt(sample.cursor);
    if (corner === 'many') return { error: 'More than two lines meet here. Click two lines instead.' };
    if (corner) {
      const pick = { a: corner.a, b: corner.b };
      const i = this.picks.findIndex((p) => (p.a === pick.a && p.b === pick.b) || (p.a === pick.b && p.b === pick.a));
      this.picks = i >= 0 ? this.picks.filter((_, j) => j !== i) : [...this.picks, pick];
      this.firstLine = null;
      return { error: null };
    }
    const id = sample.hitEntity;
    if (!id || !this.ctx.sketch().entities.get(id) || this.ctx.sketch().entities.get(id)!.kind !== 'line') {
      this.firstLine = null;
      return { error: `Click a corner, or two lines that meet at one. ${this.corner === 'fillet' ? 'Fillet' : 'Chamfer'} works on lines.` };
    }
    if (this.firstLine === null) {
      this.firstLine = id;
      return { error: null };
    }
    const first = this.firstLine;
    this.firstLine = null;
    if (first === id) return { error: null };
    const check = cornerCut(this.ctx.sketch(), modelOf(this.ctx), { a: first, b: id }, { kind: this.corner, mm: 1e-3 });
    if ('error' in check) return { error: check.error };
    this.picks = [...this.picks, { a: first, b: id }];
    return { error: null };
  }

  /** The size typed in the box (a number, a name or a formula), or null when nothing that reads is typed. */
  private size(): CornerSize | null {
    const r = readLength(this.typedText(0), this.ctx.sizeScope?.() ?? NO_SIZE_SCOPE);
    if (!r.ok) return null;
    return { kind: this.corner, mm: r.value, expr: r.expr };
  }

  protected override enter(): ToolResult {
    if (this.picks.length === 0) return { error: `Click a corner first. Then type the ${this.corner === 'fillet' ? 'radius' : 'distance'} and press Enter.` };
    if (this.typedText(0).trim() !== '') {
      const r = readLength(this.typedText(0), this.ctx.sizeScope?.() ?? NO_SIZE_SCOPE);
      if (!r.ok) return { error: r.message };
    }
    const size = this.size();
    if (!size) return { error: `Type the ${this.corner === 'fillet' ? 'radius' : 'distance'} in mm, a name or a formula, then press Enter.` };
    if (!(size.mm > 0)) return { error: `The ${this.corner === 'fillet' ? 'radius' : 'distance'} must be more than zero.` };
    const result = planCorners(this.ctx.sketch(), modelOf(this.ctx), this.picks, size, this.ctx.ids);
    if ('error' in result) return { error: result.error };
    const label = this.corner === 'fillet' ? 'Fillet' : 'Chamfer';
    this.picks = [];
    this.firstLine = null;
    this.resetEntry();
    return { commit: { kind: 'replace', edit: result, label }, error: null };
  }

  protected stepBack(): ToolResult {
    if (this.picks.length > 0 || this.firstLine !== null) {
      this.picks = [];
      this.firstLine = null;
      return {};
    }
    return this.cancel();
  }

  /** The arc or line each picked corner would get, and the two corner pieces that go, at the typed size. */
  preview(): SketchPreview {
    const size = this.size();
    const sketch = this.ctx.sketch();
    const model = modelOf(this.ctx);
    const curves: Curve[] = [];
    const removals: Curve[] = [];
    const points: Vec2[] = [];
    const marks: Vec2[] = [];
    const picks: CornerPick[] = [...this.picks];
    if (this.firstLine !== null && this.pointer) {
      const hit = this.pointer.hitEntity;
      if (hit && hit !== this.firstLine) picks.push({ a: this.firstLine, b: hit });
    }
    // Every picked corner is marked at once, so the user sees what was picked before a radius is typed.
    for (const pick of this.picks) {
      const c = cornerCut(sketch, model, pick, { kind: this.corner, mm: 1e-3 });
      if (!('error' in c)) marks.push(c.corner);
    }
    if (size && size.mm > 0) {
      for (const pick of picks) {
        const c = cornerCut(sketch, model, pick, size);
        if ('error' in c) continue;
        const shape = cornerShape(c, this.corner);
        curves.push(shape.added);
        removals.push(...shape.removals);
        points.push(c.aCut, c.bCut);
      }
    }
    return { ...EMPTY_PREVIEW, curves, removals, points, marks };
  }

  anchors(): readonly Anchor[] {
    return [];
  }

  hint(): string {
    const what = this.corner === 'fillet' ? 'radius' : 'distance';
    if (this.picks.length === 0) return `Click a corner, or two lines that meet at one. Type the ${what}, then press Enter. Esc leaves.`;
    return `${this.picks.length} corner${this.picks.length === 1 ? '' : 's'} picked. Type the ${what} and press Enter to apply it to all of them.`;
  }

  stage(): string {
    return this.corner === 'fillet' ? 'Fillet' : 'Chamfer';
  }
}
