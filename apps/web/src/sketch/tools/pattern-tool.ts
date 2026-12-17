/**
 * Linear pattern (Shift+P): click the points and circles to copy (each click toggles one), press Enter, choose the
 * direction (click a line, or press H for horizontal or V for vertical), then type the count and the spacing. The
 * count includes the original. Count 2 and Spacing 2 add a second direction, perpendicular to the first; a Count 2 of
 * 1 makes one direction only. The preview draws the copies as the values are typed. Enter makes the pattern in one
 * step and the tool closes; the count is fixed after Enter. Escape steps back: from the fields to the direction, from the
 * direction to the picks, and from the picks it cancels. The geometry is in ../edit/pattern; this class takes the input.
 */
import type { Anchor } from '../snap/types';
import type { Curve } from '../geometry/curves';
import type { Vec2 } from '../geometry/vec2';
import type { Id, SketchEntity } from '../model/types';
import { planLinearPattern, type PatternDirection } from '../edit/pattern';
import { BaseTool } from './base';
import type { NumericFieldSpec } from './numeric';
import { EMPTY_PREVIEW, type PointerSample, type SketchPreview, type ToolContext, type ToolEvent, type ToolResult } from './types';

type Stage = 'picks' | 'direction' | 'size';

/** The count of the second direction when none is typed: one copy, so there is no second direction. */
const NO_SECOND = 1;

export class PatternTool extends BaseTool {
  private picks: Id[] = [];
  private phase: Stage = 'picks';
  private direction: PatternDirection | null = null;

  constructor(ctx: ToolContext) {
    super('patternLinear', ctx);
  }

  private entities(): SketchEntity[] {
    return [...this.ctx.sketch().entities.values()];
  }

  protected fieldsFor(): readonly NumericFieldSpec[] {
    if (this.phase !== 'size') return [];
    return [
      { label: 'Count', unit: '' },
      { label: 'Spacing', unit: 'mm' },
      { label: 'Count 2', unit: '' },
      { label: 'Spacing 2', unit: 'mm' },
    ];
  }

  /** H or V chooses the direction while the direction is asked for; they are not tool shortcuts at that stage. */
  override acceptsChar(ch: string): boolean {
    if (this.phase === 'direction' && /^[hv]$/i.test(ch)) return true;
    return super.acceptsChar(ch);
  }

  override handle(event: ToolEvent): ToolResult {
    if (event.type === 'char' && this.phase === 'direction') {
      const ch = event.ch.toLowerCase();
      if (ch !== 'h' && ch !== 'v') return {};
      this.direction = { kind: ch === 'h' ? 'horizontal' : 'vertical' };
      return this.toSize();
    }
    return super.handle(event);
  }

  private toSize(): ToolResult {
    this.phase = 'size';
    this.resetEntry();
    return { error: null };
  }

  protected press(sample: PointerSample): ToolResult {
    const id = sample.hitEntity;
    if (this.phase === 'picks') {
      if (!id) return { error: 'Click the holes or points to pattern. Press Enter when all are picked.' };
      const e = this.ctx.sketch().entities.get(id);
      if (!e || (e.kind !== 'point' && e.kind !== 'circle')) return { error: 'A linear pattern copies points and circles. Click a point or a circle.' };
      this.picks = this.picks.includes(id) ? this.picks.filter((x) => x !== id) : [...this.picks, id];
      return { error: null };
    }
    if (this.phase === 'direction') {
      const e = id ? this.ctx.sketch().entities.get(id) : undefined;
      if (!id || !e || e.kind !== 'line') return { error: 'Click a line for the direction, or press H for horizontal or V for vertical.' };
      this.direction = { kind: 'line', line: id };
      return this.toSize();
    }
    return { error: 'Type the count and the spacing, then press Enter. Escape goes back to the direction.' };
  }

  protected override enter(): ToolResult {
    if (this.phase === 'picks') {
      if (this.picks.length === 0) return { error: 'Click the holes or points to pattern first, then press Enter.' };
      this.phase = 'direction';
      return { error: null };
    }
    if (this.phase === 'direction') return { error: 'Press H for horizontal, V for vertical, or click a line for the direction.' };
    return this.commit();
  }

  private commit(): ToolResult {
    if (this.direction === null) return { error: 'Choose the direction first.' };
    if (!this.hasTyped(0)) return { error: 'Type the count first: the original counts, so 5 makes four copies.' };
    if (!this.hasTyped(1)) return { error: 'Type the spacing in mm, then press Enter.' };
    const result = planLinearPattern({
      sketch: this.ctx.sketch(),
      entities: this.entities(),
      picks: this.picks,
      direction: this.direction,
      count: [this.typedOr(0, 0), this.typedOr(2, NO_SECOND)],
      distance: [this.typedOr(1, 0), this.typedOr(3, 0)],
      ids: this.ctx.ids,
      constraints: this.ctx.constraints?.() ?? [],
    });
    if ('error' in result) return { error: result.error };
    this.reset();
    // One pattern is one operation: once it is in, the tool closes, as the mirror does.
    return { commit: { kind: 'add', batch: result.batch }, error: null, cancelled: true };
  }

  private reset(): void {
    this.picks = [];
    this.phase = 'picks';
    this.direction = null;
    this.resetEntry();
  }

  protected override stepBack(): ToolResult {
    if (this.phase === 'size') {
      this.phase = 'direction';
      this.resetEntry();
      return {};
    }
    if (this.phase === 'direction') {
      this.phase = 'picks';
      this.direction = null;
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
    if (this.phase !== 'size' || this.direction === null) return { ...EMPTY_PREVIEW, highlights };
    const count1 = this.numeric.value(0);
    const dist1 = this.numeric.value(1);
    if (count1 === null || dist1 === null) return { ...EMPTY_PREVIEW, highlights };
    let n = 0;
    const result = planLinearPattern({
      sketch: this.ctx.sketch(),
      entities: this.entities(),
      picks: this.picks,
      direction: this.direction,
      count: [count1, this.numeric.value(2) ?? NO_SECOND],
      distance: [dist1, this.numeric.value(3) ?? 0],
      ids: { next: (prefix: string) => `preview-${prefix}${++n}` },
      constraints: this.ctx.constraints?.() ?? [],
    });
    if ('error' in result) return { ...EMPTY_PREVIEW, highlights };
    return { ...EMPTY_PREVIEW, ...previewOf(this.ctx, result.batch.entities, result.points), highlights };
  }

  override anchors(): readonly Anchor[] {
    return [];
  }

  override hint(): string {
    if (this.phase === 'picks') {
      if (this.picks.length === 0) return 'Click the holes or points to pattern. Click again to unpick. Press Enter when all are picked.';
      return `${this.picks.length} picked. Click more, or press Enter to choose the direction.`;
    }
    if (this.phase === 'direction') return 'Click a line for the direction, or press H for horizontal or V for vertical. Escape goes back to the picks.';
    return 'Type the count (the original counts) and the spacing in mm. Enter makes the pattern; the count is fixed after Enter. Count 2 of 1 gives one direction.';
  }

  override stage(): string {
    return this.phase === 'picks' ? 'Pick holes or points' : this.phase === 'direction' ? 'Direction' : 'Count and spacing';
  }
}

/**
 * The copies as the preview draws them: each circle at its copy's centre (the copy's centre is in the batch, or the
 * sketch for the original), and each helper line as a guide between its two points.
 */
function previewOf(ctx: ToolContext, entities: readonly SketchEntity[], points: readonly Vec2[]): { curves: Curve[]; points: Vec2[]; guides: { from: Vec2; to: Vec2 }[] } {
  const at = new Map<Id, Vec2>();
  for (const [id, p] of ctx.sketch().points) at.set(id, p);
  for (const e of entities) if (e.kind === 'point') at.set(e.id, { x: e.x, y: e.y });
  const curves: Curve[] = [];
  const guides: { from: Vec2; to: Vec2 }[] = [];
  for (const e of entities) {
    if (e.kind === 'circle') {
      const c = at.get(e.center);
      if (c) curves.push({ kind: 'circle', c, r: e.radius });
    } else if (e.kind === 'line') {
      const a = at.get(e.start);
      const b = at.get(e.end);
      if (a && b) guides.push({ from: a, to: b });
    }
  }
  return { curves, points: [...points], guides };
}
