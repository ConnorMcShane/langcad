import { textContours } from '@cad/document';
import type { Anchor } from '../snap/types';
import { BaseTool } from './base';
import { BatchBuilder } from './builder';
import type { NumericFieldSpec, NumericHud } from './numeric';
import { EMPTY_PREVIEW, type PointerSample, type SketchPreview, type ToolContext, type ToolEvent, type ToolResult } from './types';
import type { Curve } from '../geometry/curves';

const FONT = 'Helvetiker';
const MAX_TEXT = 200;

/**
 * Text: a click for the start of the baseline, the letters, Enter. The height of a capital is a number field: digits typed before
 * the click go to it, and Tab moves between it and the letters after the click. The next text starts with the last height.
 */
export class TextTool extends BaseTool {
  private anchor: PointerSample | null = null;
  private textValue = '';
  private height = 10;
  /** After the click: whether keys go to the height, not to the letters. */
  private sizing = false;

  constructor(ctx: ToolContext) {
    super('text', ctx);
  }

  protected fieldsFor(): readonly NumericFieldSpec[] {
    return [{ label: 'Height', unit: 'mm' }];
  }

  protected override measured(): readonly number[] {
    return [this.height];
  }

  override hud(): NumericHud | null {
    const hud = super.hud();
    if (!hud || !this.anchor) return hud;
    const letters = { label: 'Text', unit: '', text: this.textValue, active: !this.sizing, value: null, measured: null };
    return { ...hud, fields: [letters, ...hud.fields.map((f) => ({ ...f, active: this.sizing }))] };
  }

  protected press(sample: PointerSample): ToolResult {
    if (this.anchor) return this.commit();
    if (!this.sizeOk()) return { error: 'The height must be more than 0 mm.' };
    this.anchor = sample;
    this.textValue = '';
    this.sizing = false;
    return {};
  }

  override handle(event: ToolEvent): ToolResult {
    if (!this.anchor) return super.handle(event);
    switch (event.type) {
      case 'next':
        this.sizing = !this.sizing;
        return {};
      case 'enter':
      case 'finish':
        return this.commit();
      case 'char':
        if (this.sizing) return super.handle(event);
        if (event.ch.length === 1 && this.textValue.length < MAX_TEXT && !/[\r\n]/.test(event.ch)) this.textValue += event.ch;
        return {};
      case 'backspace':
        if (this.sizing) return super.handle(event);
        this.textValue = this.textValue.slice(0, -1);
        return {};
      case 'escape':
        if (this.textValue) this.textValue = '';
        else this.anchor = null;
        this.sizing = false;
        return {};
      default:
        return super.handle(event);
    }
  }

  override acceptsChar(ch: string): boolean {
    return (this.anchor !== null && !this.sizing) || super.acceptsChar(ch);
  }

  private sizeOk(): boolean {
    return !this.anyTypedInvalid() && this.typedOr(0, this.height) > 0;
  }

  private commit(): ToolResult {
    if (!this.anchor || !this.textValue.trim()) return { error: 'Type text before placing it.' };
    if (!this.sizeOk()) return { error: 'The height must be more than 0 mm.' };
    this.height = this.typedOr(0, this.height);
    const b = new BatchBuilder(this.ctx.ids);
    b.text(b.point(this.anchor.point, this.anchor.snap), this.textValue.trim(), this.height, FONT);
    this.anchor = null;
    this.textValue = '';
    this.sizing = false;
    this.resetEntry();
    return { commit: { kind: 'add', batch: b.build() } };
  }

  preview(): SketchPreview {
    const at = this.anchor?.point ?? this.pointer?.point;
    if (!at || !this.textValue || !this.sizeOk()) return EMPTY_PREVIEW;
    const contours = textContours({ value: this.textValue, height: this.typedOr(0, this.height), font: FONT, rotation: 0 }, at);
    const curves: Curve[] = contours.flatMap((pts) => pts.slice(1).map((p, i) => ({ kind: 'line' as const, a: pts[i]!, b: p })));
    return { ...EMPTY_PREVIEW, curves, points: this.anchor ? [this.anchor.point] : [] };
  }

  anchors(): readonly Anchor[] {
    return [];
  }

  hint(): string {
    return this.anchor ? 'Type text, then press Enter to place it. Tab changes the height; Esc clears or cancels.' : 'Click where the text starts. Type a number first for the height of its capitals.';
  }

  stage(): string {
    return this.anchor ? 'Type text' : 'Place text';
  }

  protected stepBack(): ToolResult {
    return this.cancel();
  }
}
