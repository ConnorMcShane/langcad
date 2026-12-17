/**
 * Shared behaviour of the sketch tools: event routing, typed entry, Escape
 * handling and the preview helpers. Each tool supplies its stages.
 */
import type { Anchor } from '../snap/types';
import type { NumericFieldSpec } from './numeric';
import { NumericEntry, type NumericHud } from './numeric';
import { EMPTY_PREVIEW, type PointerSample, type SketchPreview, type SketchTool, type ToolContext, type ToolEvent, type ToolKind, type ToolResult } from './types';

export abstract class BaseTool implements SketchTool {
  protected readonly numeric = new NumericEntry();
  protected pointer: PointerSample | null = null;

  constructor(
    readonly kind: ToolKind,
    protected readonly ctx: ToolContext,
  ) {}

  handle(event: ToolEvent): ToolResult {
    this.syncFields();
    switch (event.type) {
      case 'move':
        this.pointer = event.sample;
        return this.move(event.sample);
      case 'release':
        this.pointer = event.sample;
        return this.release(event.sample);
      case 'press':
        this.pointer = event.sample;
        return this.press(event.sample);
      case 'finish':
        this.numeric.clear();
        return this.finish();
      case 'enter':
        return this.enter();
      case 'escape':
        if (this.numeric.hasInput()) {
          this.numeric.clear();
          return {};
        }
        return this.stepBack();
      case 'backspace':
        this.numeric.backspace();
        return {};
      case 'next':
        this.numeric.next();
        return {};
      case 'char':
        this.numeric.type(event.ch);
        return {};
      case 'value':
        return this.value(event.text);
    }
  }

  /** Pointer movement. Tools that draw or sweep with the pointer override it. */
  protected move(_sample: PointerSample): ToolResult {
    return {};
  }

  /** Button released. Only tools that act on a drag override it. */
  protected release(_sample: PointerSample): ToolResult {
    return {};
  }

  /** The value box committed with this text. Only tools with a value box override it. */
  protected value(_text: string): ToolResult {
    return {};
  }

  /** Typed-entry fields for the current stage. Empty when the stage takes no numbers. */
  protected abstract fieldsFor(): readonly NumericFieldSpec[];
  protected abstract press(sample: PointerSample): ToolResult;
  /** Enter with typed values or without them. The default does nothing. */
  protected enter(): ToolResult {
    return {};
  }
  /** Enter or double-click while in a chain. The default does nothing. */
  protected finish(): ToolResult {
    return {};
  }
  /** Escape with nothing typed: step back one stage, or cancel the tool when already at the first. */
  protected abstract stepBack(): ToolResult;
  abstract preview(): SketchPreview;
  abstract anchors(): readonly Anchor[];
  abstract hint(): string;
  abstract stage(): string;

  hud(): NumericHud | null {
    this.syncFields();
    if (this.numeric.fieldCount === 0) return null;
    const hud = this.numeric.hud();
    const measured = this.measured();
    return { ...hud, fields: hud.fields.map((f, i) => ({ ...f, measured: measured[i] ?? null })) };
  }

  /** The live value of each field from the pointer, in the field's unit. Shown while the field is untyped. */
  protected measured(): readonly (number | null)[] {
    return [];
  }

  /** The typed value of field `index`, if any, otherwise the fallback. */
  protected typedOr(index: number, fallback: number): number {
    return this.numeric.value(index) ?? fallback;
  }

  /** The raw text typed into field `index`. */
  protected typedText(index: number): string {
    return this.numeric.text(index);
  }

  acceptsChar(ch: string): boolean {
    return this.numeric.acceptsChar(ch);
  }

  protected hasTyped(index: number): boolean {
    return this.numeric.value(index) !== null;
  }

  protected anyTypedInvalid(): boolean {
    for (let i = 0; i < this.numeric.fieldCount; i++) if (this.numeric.invalid(i)) return true;
    return false;
  }

  /** Clears typed text. Called whenever the stage changes, so a value never carries over. */
  protected resetEntry(): void {
    this.numeric.clear();
  }

  protected cancel(): ToolResult {
    return { cancelled: true };
  }

  protected emptyPreview(): SketchPreview {
    return EMPTY_PREVIEW;
  }

  private syncFields(): void {
    this.numeric.setFields(this.fieldsFor());
  }
}
