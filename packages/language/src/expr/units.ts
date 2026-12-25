// Dimensions and unit symbols. Canonical storage is millimetres for length and radians for
// angle, so every quantity is stored in canonical units and arithmetic never converts again.

/** Integer exponents of the base dimensions. Dimensionless is {0, 0}. */
export interface Dimension {
  readonly length: number;
  readonly angle: number;
}

export const DIMENSIONLESS: Dimension = { length: 0, angle: 0 };
export const LENGTH: Dimension = { length: 1, angle: 0 };
export const ANGLE: Dimension = { length: 0, angle: 1 };

export function dimEquals(a: Dimension, b: Dimension): boolean {
  return a.length === b.length && a.angle === b.angle;
}

export function dimMul(a: Dimension, b: Dimension): Dimension {
  return { length: a.length + b.length, angle: a.angle + b.angle };
}

export function dimDiv(a: Dimension, b: Dimension): Dimension {
  return { length: a.length - b.length, angle: a.angle - b.angle };
}

export function dimPow(a: Dimension, n: number): Dimension {
  return { length: a.length * n, angle: a.angle * n };
}

export function formatDimension(d: Dimension): string {
  if (d.length === 0 && d.angle === 0) return 'dimensionless';
  const parts: string[] = [];
  if (d.length !== 0) parts.push(d.length === 1 ? 'length' : `length^${d.length}`);
  if (d.angle !== 0) parts.push(d.angle === 1 ? 'angle' : `angle^${d.angle}`);
  return parts.join('*');
}

interface UnitDef {
  readonly dim: Dimension;
  /** Multiply a value in this unit by `factor` to get canonical units. */
  readonly factor: number;
}

/**
 * Unit symbols. A symbol is read as a unit only directly after a numeric literal
 * (for example `31.8 mm`), so a parameter named `m` still works in `m * 2`.
 */
export const UNITS: Readonly<Record<string, UnitDef>> = {
  mm: { dim: LENGTH, factor: 1 },
  cm: { dim: LENGTH, factor: 10 },
  m: { dim: LENGTH, factor: 1000 },
  in: { dim: LENGTH, factor: 25.4 },
  ft: { dim: LENGTH, factor: 304.8 },
  rad: { dim: ANGLE, factor: 1 },
  deg: { dim: ANGLE, factor: Math.PI / 180 },
};

/**
 * Units of other physical quantities. The model has no such dimension, so these are named in a message rather than
 * computed: "kg is a mass unit, not a length".
 */
export const OTHER_UNIT_KINDS: Readonly<Record<string, string>> = {
  kg: 'mass',
  g: 'mass',
  lb: 'mass',
  s: 'time',
  min: 'time',
  h: 'time',
};

/**
 * The words for a unit that cannot be used in a field of the expected dimension. `code` is the expression error code.
 * Lengths and angles name the units they take, so the user knows what to type instead.
 */
export function unitProblemText(code: 'WRONG_UNIT' | 'UNKNOWN_UNIT', message: string, expected: Dimension): string {
  if (dimEquals(expected, LENGTH)) {
    const hint = 'Lengths use mm, cm, m, in or ft.';
    return code === 'WRONG_UNIT' ? `${message}, not a length. ${hint}` : `${message}. ${hint}`;
  }
  if (dimEquals(expected, ANGLE)) {
    const hint = 'Angles use deg or rad.';
    return code === 'WRONG_UNIT' ? `${message}, not an angle. ${hint}` : `${message}. ${hint}`;
  }
  return message;
}

export function isUnitSymbol(s: string): boolean {
  return Object.prototype.hasOwnProperty.call(UNITS, s);
}

/** Canonical unit label for a dimension, used in UI text. */
export function dimensionKind(d: Dimension): 'length' | 'angle' | 'number' | 'other' {
  if (dimEquals(d, LENGTH)) return 'length';
  if (dimEquals(d, ANGLE)) return 'angle';
  if (dimEquals(d, DIMENSIONLESS)) return 'number';
  return 'other';
}
