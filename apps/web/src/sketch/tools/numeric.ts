/**
 * Typed numeric entry for the sketch tools. The user types into the active
 * field (digits, a decimal point, a leading minus), moves between fields with
 * Tab, removes characters with Backspace. Empty fields follow the pointer.
 */

export interface NumericFieldSpec {
  readonly label: string;
  /** Unit shown after the value. Lengths are mm, angles are degrees. */
  readonly unit: 'mm' | 'deg' | '';
}

export interface NumericHud {
  /** `measured` is the live value from the pointer, shown greyed while nothing is typed. Null when there is none. */
  readonly fields: readonly { label: string; unit: string; text: string; active: boolean; value: number | null; measured: number | null }[];
  /** Set when the typed text does not parse. */
  readonly error: string | null;
}

const NUMBER_CHARS = /^[0-9.\-]$/;

export class NumericEntry {
  private specs: readonly NumericFieldSpec[] = [];
  private texts: string[] = [];
  private active = 0;

  /** Sets the fields for the current step. Typed text in fields that remain is kept. */
  setFields(specs: readonly NumericFieldSpec[]): void {
    const sameLayout = specs.length === this.specs.length && specs.every((s, i) => s.label === this.specs[i]?.label);
    if (!sameLayout) {
      this.specs = specs;
      this.texts = specs.map(() => '');
      this.active = 0;
    }
  }

  get fieldCount(): number {
    return this.specs.length;
  }

  /** Accepts a key. Returns true when the key was used by the entry. */
  type(ch: string): boolean {
    if (!NUMBER_CHARS.test(ch) || this.specs.length === 0) return false;
    const current = this.texts[this.active] ?? '';
    if (ch === '-') {
      // A minus sign is only allowed at the start, and toggles off when typed again.
      this.texts[this.active] = current.startsWith('-') ? current.slice(1) : `-${current}`;
      return true;
    }
    if (ch === '.' && current.includes('.')) return true;
    this.texts[this.active] = current + ch;
    return true;
  }

  backspace(): boolean {
    const current = this.texts[this.active] ?? '';
    if (!current) return false;
    this.texts[this.active] = current.slice(0, -1);
    return true;
  }

  /** Moves to the next field, wrapping. Returns false when there is only one field. */
  next(): boolean {
    if (this.specs.length < 2) return false;
    this.active = (this.active + 1) % this.specs.length;
    return true;
  }

  clear(): void {
    this.texts = this.specs.map(() => '');
    this.active = 0;
  }

  /** True when any field holds text. */
  hasInput(): boolean {
    return this.texts.some((t) => t.length > 0);
  }

  /** The value of one field, or null when it is empty or does not parse. */
  value(index: number): number | null {
    const text = this.texts[index] ?? '';
    if (text === '' || text === '-' || text === '.' || text === '-.') return null;
    const n = Number(text);
    return Number.isFinite(n) ? n : null;
  }

  /** True when the field holds text that does not parse, such as "1.2.3". */
  invalid(index: number): boolean {
    const text = this.texts[index] ?? '';
    return text !== '' && this.value(index) === null && text !== '-' && text !== '.' && text !== '-.';
  }

  hud(): NumericHud {
    const fields = this.specs.map((s, i) => ({
      label: s.label,
      unit: s.unit,
      text: this.texts[i] ?? '',
      active: i === this.active,
      value: this.value(i),
      measured: null as number | null,
    }));
    return { fields, error: null };
  }
}
