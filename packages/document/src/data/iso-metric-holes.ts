// ISO metric hole sizes for the hole tool, as plain data. All lengths are millimetres.
//
// Clearance holes: ISO 273:1979, "Fasteners - Clearance holes for bolts and screws", fine, medium and coarse series.
// They are named here close, normal and loose. The normal-fit values for M2 to M12 agree with the public charts that
// quote ISO 273 and ASME B18.2.8 (checked on 2026-12-16 against the Albany County Fasteners clearance hole chart, which
// labels the series H12, H13 and H14, and an Ames Metric Clearance Hole Chart). M2.5 is from the same ISO 273 table
// and was not checked against a second chart. Confirm every value against the purchased standard before a
// safety-critical use.
//
// Tapping drill: the usual drill for a coarse ISO metric thread (about 75 % thread depth), as in the tapping-drill tables
// of Machinery's Handbook. These values were typed from that practice and were NOT checked against a table in this
// build: confirm them before use. It is not a clearance hole. Do not use it for a bolt that passes through.
//
// The hole tool takes these numbers as typed millimetre expressions. It never reads this file at run time.

export const ISO_METRIC_HOLE_SOURCES = {
  clearance: 'ISO 273:1979 fine, medium and coarse clearance series, named close, normal and loose',
  tapDrill: 'coarse-thread tapping drill sizes (about 75 % thread depth), as in Machinery’s Handbook; not yet checked against a table',
} as const;

export interface IsoMetricHole {
  /** The thread designation, for example "M6". */
  readonly designation: string;
  /** Nominal diameter, mm. */
  readonly nominal: number;
  /** Coarse pitch, mm. */
  readonly pitch: number;
  /** Tapping drill diameter, mm. */
  readonly tapDrill: number;
  /** Clearance hole diameters, mm: close = fine series, normal = medium, loose = coarse. */
  readonly clearance: { readonly close: number; readonly normal: number; readonly loose: number };
}

export const ISO_METRIC_HOLES: readonly IsoMetricHole[] = [
  { designation: 'M2', nominal: 2, pitch: 0.4, tapDrill: 1.6, clearance: { close: 2.2, normal: 2.4, loose: 2.6 } },
  { designation: 'M2.5', nominal: 2.5, pitch: 0.45, tapDrill: 2.05, clearance: { close: 2.7, normal: 2.9, loose: 3.1 } },
  { designation: 'M3', nominal: 3, pitch: 0.5, tapDrill: 2.5, clearance: { close: 3.2, normal: 3.4, loose: 3.6 } },
  { designation: 'M4', nominal: 4, pitch: 0.7, tapDrill: 3.3, clearance: { close: 4.3, normal: 4.5, loose: 4.8 } },
  { designation: 'M5', nominal: 5, pitch: 0.8, tapDrill: 4.2, clearance: { close: 5.3, normal: 5.5, loose: 5.8 } },
  { designation: 'M6', nominal: 6, pitch: 1, tapDrill: 5, clearance: { close: 6.4, normal: 6.6, loose: 7 } },
  { designation: 'M8', nominal: 8, pitch: 1.25, tapDrill: 6.8, clearance: { close: 8.4, normal: 9, loose: 10 } },
  { designation: 'M10', nominal: 10, pitch: 1.5, tapDrill: 8.5, clearance: { close: 10.5, normal: 11, loose: 12 } },
  { designation: 'M12', nominal: 12, pitch: 1.75, tapDrill: 10.2, clearance: { close: 13, normal: 13.5, loose: 14.5 } },
];

/** The table row for a designation such as "M6", or undefined when the table has no such size. */
export function isoMetricHole(designation: string): IsoMetricHole | undefined {
  return ISO_METRIC_HOLES.find((h) => h.designation === designation);
}
