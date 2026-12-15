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
  rad: { dim: ANGLE, factor: 1 },
  deg: { dim: ANGLE, factor: Math.PI / 180 },
};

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
