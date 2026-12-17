// ISO metric thread sizes for the thread tool (P7-03), as plain data. All lengths are millimetres. This is the one place
// the thread tool reads sizes from. M2 to M12 share the rows of the hole table (ISO_METRIC_HOLES): nominal diameter, coarse
// pitch. They are not copied here. M14 to M24 are added below.
//
// Sources and their limits:
// - Coarse pitches, M2 to M12: the hole table (ISO 261, coarse series), see iso-metric-holes.ts.
// - Coarse pitches, M14 to M24: ISO 261 coarse series, as recalled for this table (M14 2, M16 2, M18 2.5, M20 2.5, M22 2.5,
//   M24 3). Not read from the standard or a chart in this mission. Confirm against the purchased standard.
// - Fine pitches: the usual ISO 261 fine series for these sizes (M8x1, M10x1.25, M12x1.25, M16x1.5, M20x1.5, M24x2), as
//   recalled. Not read from a chart in this mission. Confirm before a safety-critical use.
// - The minor diameter of an internal thread is d - 1.08253 P (ISO 68-1 basic profile), the same factor the kernel's thread
//   groove uses (packages/kernel/src/thread.ts).
// The thread tool takes these numbers as data. It never reads a standard or a chart at run time.

import { ISO_METRIC_HOLES } from './iso-metric-holes';

export const ISO_METRIC_THREAD_SOURCES = {
  coarse: 'ISO 261 coarse series: M2 to M12 shared with the hole table; M14 to M24 as recalled (not checked against the standard)',
  fine: 'ISO 261 common fine pitches for M8 to M24, as recalled (not checked against the standard)',
  minor: 'ISO 68-1 basic profile: internal minor diameter d - 1.08253 P, the factor the kernel uses',
} as const;

/** The minor diameter factor, mm per mm of pitch (ISO 68-1 basic profile). The kernel uses the same value. */
export const MINOR_FACTOR = 1.08253;

export interface IsoMetricThread {
  /** The size's name: "M6" for the coarse pitch, "M8x1" for a fine pitch. */
  readonly designation: string;
  /** The nominal (major) diameter, mm. */
  readonly nominal: number;
  /** The pitch, mm. */
  readonly pitch: number;
  readonly series: 'coarse' | 'fine';
}

const COARSE_EXTRA: readonly { readonly nominal: number; readonly pitch: number }[] = [
  { nominal: 14, pitch: 2 },
  { nominal: 16, pitch: 2 },
  { nominal: 18, pitch: 2.5 },
  { nominal: 20, pitch: 2.5 },
  { nominal: 22, pitch: 2.5 },
  { nominal: 24, pitch: 3 },
];

const FINE: readonly { readonly nominal: number; readonly pitch: number }[] = [
  { nominal: 8, pitch: 1 },
  { nominal: 10, pitch: 1.25 },
  { nominal: 12, pitch: 1.25 },
  { nominal: 16, pitch: 1.5 },
  { nominal: 20, pitch: 1.5 },
  { nominal: 24, pitch: 2 },
];

const coarse: IsoMetricThread[] = [
  ...ISO_METRIC_HOLES.map((h) => ({ designation: h.designation, nominal: h.nominal, pitch: h.pitch, series: 'coarse' as const })),
  ...COARSE_EXTRA.map((c) => ({ designation: `M${c.nominal}`, nominal: c.nominal, pitch: c.pitch, series: 'coarse' as const })),
];

const fine: IsoMetricThread[] = FINE.map((f) => ({ designation: `M${f.nominal}x${f.pitch}`, nominal: f.nominal, pitch: f.pitch, series: 'fine' as const }));

/** Every size the thread tool offers, coarse sizes first, in nominal order. */
export const ISO_METRIC_THREADS: readonly IsoMetricThread[] = [...coarse, ...fine].sort((a, b) => a.nominal - b.nominal || (a.series === b.series ? 0 : a.series === 'coarse' ? -1 : 1));

/** The table row for a designation such as "M6" or "M8x1", or undefined when the table has no such size. */
export function isoMetricThread(designation: string): IsoMetricThread | undefined {
  return ISO_METRIC_THREADS.find((t) => t.designation === designation.trim());
}

/** The internal minor diameter of a thread: d - 1.08253 P. */
export function minorDiameter(nominal: number, pitch: number): number {
  return nominal - MINOR_FACTOR * pitch;
}

/** How close a cylinder must be to a size's diameter to fit it, mm. */
export const FIT_TOLERANCE_MM = 0.02;

/**
 * The diameter a cylinder must have for a size: a rod, the nominal diameter; a bore, the minor diameter plus the clearance.
 */
export function fittingDiameter(size: IsoMetricThread, kind: 'external' | 'internal', clearance: number): number {
  return kind === 'external' ? size.nominal : minorDiameter(size.nominal, size.pitch) + clearance;
}

/** The sizes of the table that a cylinder of this diameter fits, with this clearance (none, one, or more). */
export function sizesFitting(diameter: number, kind: 'external' | 'internal', clearance: number): IsoMetricThread[] {
  return ISO_METRIC_THREADS.filter((t) => Math.abs(diameter - fittingDiameter(t, kind, clearance)) <= FIT_TOLERANCE_MM);
}
