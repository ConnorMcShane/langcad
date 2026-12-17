/**
 * Circular pattern (Shift+G): click the points and circles to copy (each click toggles one), press Enter, click the centre
 * point, then type the count (the original counts) and the angle in degrees (360 for a full circle; the default). The
 * preview draws the copies and their construction circle as the values are typed. Enter makes the pattern in one step and the
 * tool closes; the count is fixed after Enter. Escape steps back: from the count to the centre, from the centre to the
 * picks, and from the picks it cancels. The geometry is in ../edit/circular-pattern; this class takes the input.
 */
import type { Anchor } from '../snap/types';
import type { Curve } from '../geometry/curves';
import type { Vec2 } from '../geometry/vec2';
import type { Id, SketchEntity } from '../model/types';
import { planCircularPattern } from '../edit/circular-pattern';
import { BaseTool } from './base';
import type { NumericFieldSpec } from './numeric';
import { EMPTY_PREVIEW, type PointerSample, type SketchPreview, type ToolContext, type ToolResult } from './types';

type Phase = 'picks' | 'centre' | 'size';

/** The angle when none is typed: a full circle. */
const FULL_CIRCLE = 360;

export class CircularPatternTool extends BaseTool {
  private picks: Id[] = [];
  private phase: Phase = 'picks';
  private centre: Id | null = null;

  constructor(ctx: ToolContext) {
    super('patternCircular', ctx);
  }

  private entities(): SketchEntity[] {
    return [...this.ctx.sketch().entities.values()];
  }

  protected fieldsFor(): readonly NumericFieldSpec[] {
    if (this.phase !== 'size') return [];
    return [
      { label: 'Count', unit: '' },
      { label: 'Angle', unit: 'deg' },
    ];
  }

  protected press(sample: PointerSample): ToolResult {
    const id = sample.hitEntity;
    if (this.phase === 'picks') {
      if (!id) return { error: 'Click the holes or points to pattern. Press Enter when all are picked.' };
      const e = this.ctx.sketch().entities.get(id);
      if (!e || (e.kind !== 'point' && e.kind !== 'circle')) return { error: 'A circular pattern copies points and circles. Click a point or a circle.' };
      this.picks = this.picks.includes(id) ? this.picks.filter((x) => x !== id) : [...this.picks, id];
      return { error: null };
    }
    if (this.phase === 'centre') {
      if (!id) return { error: 'Click the centre point of the pattern.' };
      const e = this.ctx.sketch().entities.get(id);
      if (!e || e.kind !== 'point') return { error: 'The centre is a point. Click a point, not a circle or a line.' };
      this.centre = id;
      this.phase = 'size';
      this.resetEntry();
      return { error: null };
    }
    return { error: 'Type the count and the angle, then press Enter. Escape goes back to the centre.' };
  }

  protected override enter(): ToolResult {
    if (this.phase === 'picks') {
      if (this.picks.length === 0) return { error: 'Click the holes or points to pattern first, then press Enter.' };
      this.phase = 'centre';
      return { error: null };
    }
    if (this.phase === 'centre') return { error: 'Click the centre point of the pattern first.' };
    return this.commit();
  }

  private commit(): ToolResult {
    if (this.centre === null) return { error: 'Click the centre point of the pattern first.' };
    if (!this.hasTyped(0)) return { error: 'Type the count first: the original counts, so 6 makes five copies.' };
    const result = planCircularPattern({
      sketch: this.ctx.sketch(),
      entities: this.entities(),
      constraints: this.ctx.constraints?.() ?? [],
      picks: this.picks,
      centre: this.centre,
      count: this.typedOr(0, 0),
      angle: this.typedOr(1, FULL_CIRCLE),
      ids: this.ctx.ids,
    });
    if ('error' in result) return { error: result.error };
    this.reset();
    // One pattern is one operation: once it is in, the tool closes, as the linear pattern does.
    return { commit: { kind: 'add', batch: result.batch }, error: null, cancelled: true };
  }

  private reset(): void {
    this.picks = [];
    this.phase = 'picks';
    this.centre = null;
    this.resetEntry();
  }

  protected override stepBack(): ToolResult {
    if (this.phase === 'size') {
      this.phase = 'centre';
      this.centre = null;
      this.resetEntry();
      return {};
    }
    if (this.phase === 'centre') {
      this.phase = 'picks';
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
    if (this.phase !== 'size' || this.centre === null) return { ...EMPTY_PREVIEW, highlights };
    const count = this.numeric.value(0);
    if (count === null) return { ...EMPTY_PREVIEW, highlights };
    let n = 0;
    const result = planCircularPattern({
      sketch: this.ctx.sketch(),
      entities: this.entities(),
      constraints: this.ctx.constraints?.() ?? [],
      picks: this.picks,
      centre: this.centre,
      count,
      angle: this.numeric.value(1) ?? FULL_CIRCLE,
      ids: { next: (prefix: string) => `preview-${prefix}${++n}` },
    });
    if ('error' in result) return { ...EMPTY_PREVIEW, highlights };
    // The copies' circles, at their centres; the construction circles about the centre, drawn as the ring.
    const at = new Map<Id, Vec2>();
    for (const [id, p] of this.ctx.sketch().points) at.set(id, p);
    for (const e of result.batch.entities) if (e.kind === 'point') at.set(e.id, { x: e.x, y: e.y });
    const curves: Curve[] = [];
    for (const e of result.batch.entities) {
      if (e.kind !== 'circle') continue;
      const c = at.get(e.center);
      if (c) curves.push({ kind: 'circle', c, r: e.radius });
    }
    return {
      ...EMPTY_PREVIEW,
      curves,
      points: [...result.points],
      guides: [...result.guides],
      highlights,
    };
  }

  override anchors(): readonly Anchor[] {
    return [];
  }

  override hint(): string {
    if (this.phase === 'picks') {
      if (this.picks.length === 0) return 'Click the holes or points to pattern. Click again to unpick. Press Enter when all are picked.';
      return `${this.picks.length} picked. Click more, or press Enter and then the centre point.`;
    }
    if (this.phase === 'centre') return 'Click the centre point of the pattern. Escape goes back to the picks.';
    return 'Type the count (the original counts) and the angle in degrees: 360 for a full circle. Enter makes the pattern; the count is fixed after Enter.';
  }

  override stage(): string {
    return this.phase === 'picks' ? 'Pick holes or points' : this.phase === 'centre' ? 'Centre' : 'Count and angle';
  }
}
