import { textContours } from '@cad/document';
import type { Anchor } from '../snap/types';
import { BaseTool } from './base';
import { BatchBuilder } from './builder';
import { EMPTY_PREVIEW, type PointerSample, type SketchPreview, type ToolContext, type ToolEvent, type ToolResult } from './types';
import type { Curve } from '../geometry/curves';

export class TextTool extends BaseTool {
  private anchor: PointerSample | null = null;
  private textValue = '';
  constructor(ctx: ToolContext) { super('text', ctx); }
  protected fieldsFor() { return []; }
  protected press(sample: PointerSample): ToolResult {
    if (!this.anchor) { this.anchor = sample; this.textValue = ''; return {}; }
    return this.commit();
  }
  override handle(event: ToolEvent): ToolResult {
    if (this.anchor && event.type === 'char') {
      if (event.ch.length === 1 && this.textValue.length < 200 && !/[\r\n]/.test(event.ch)) this.textValue += event.ch;
      return {};
    }
    if (this.anchor && event.type === 'backspace') { this.textValue = this.textValue.slice(0, -1); return {}; }
    if (this.anchor && event.type === 'enter') return this.commit();
    if (event.type === 'escape' && this.textValue) { this.textValue = ''; return {}; }
    if (event.type === 'escape' && this.anchor) { this.anchor = null; return {}; }
    return super.handle(event);
  }
  override acceptsChar(ch: string): boolean { return Boolean(this.anchor) || super.acceptsChar(ch); }
  private commit(): ToolResult {
    if (!this.anchor || !this.textValue.trim()) return { error: 'Type text before placing it.' };
    const b = new BatchBuilder(this.ctx.ids); const p = b.point(this.anchor.point, this.anchor.snap); b.text(p, this.textValue.trim());
    this.anchor = null; this.textValue = '';
    return { commit: { kind: 'add', batch: b.build() } };
  }
  preview(): SketchPreview {
    const at = this.anchor?.point ?? this.pointer?.point;
    if (!at || !this.textValue) return EMPTY_PREVIEW;
    const contours = textContours(this.textValue, 10, 'Helvetiker', 0, at);
    const curves: Curve[] = contours.flatMap((pts) => pts.slice(1).map((p, i) => ({ kind: 'line' as const, a: pts[i]!, b: p })));
    return { ...EMPTY_PREVIEW, curves, points: this.anchor ? [this.anchor.point] : [] };
  }
  anchors(): readonly Anchor[] { return []; }
  hint(): string { return this.anchor ? 'Type text, then press Enter to place it. Backspace edits; Esc clears or cancels.' : 'Click the text baseline start, type text, then press Enter.'; }
  stage(): string { return this.anchor ? 'Type text' : 'Place text'; }
  protected stepBack(): ToolResult { return this.cancel(); }
}
