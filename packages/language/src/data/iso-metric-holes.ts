// ISO metric hole sizes for the hole tool, as plain data. All lengths are millimetres.
//
// Clearance holes. The series names come from ISO 273:1979 (fine, medium, coarse), named here close, normal and loose.
// The values were read on 2026-12-16 from the Ames Metric Clearance Hole Chart (amesweb.info/Screws/metric-clearance-hole-chart.aspx),
// which cites ASME B18.2.8, not ISO 273: close, normal and loose columns for M2, M2.5, M3, M4, M5, M6, M8, M10 and M12 all
// match. The Albany County Fasteners chart (series labelled H12, H13, H14) agreed with the normal column for M2 to M12
// when checked earlier. M2.5 has only the Ames chart as a source. Confirm the values against the purchased standard
// before a safety-critical use.
//
// Tapping drill: read on 2026-12-16 from the Ames Metric Tap Drill Chart, "Coarse Thread" (amesweb.info/Screws/metric-tap-drill-chart.aspx).
// Every row matches: M2 1.60, M2.5 2.05, M3 2.50, M4 3.30, M5 4.20, M6 5.00, M8 6.80, M10 8.50, M12 10.20. That chart does
// not state its percentage of thread engagement, so the basis is the coarse-thread practice of about 75 %. Disagreements
// found, not resolved here: the Wikipedia "Drill and tap size chart" lists M8 as 6.9 and M12 as 10.5 with no cited basis
// (the page is tagged as disputed), and a search summary cited Drill America and McMaster-Carr at 6.7 for M8. The HPA Fab
// tapping guide could not be read by the fetch tool. Use the tap drill for a threaded hole only. It is not a clearance
// hole; do not use it for a bolt that passes through.
//
// The hole tool takes these numbers as typed millimetre expressions. It never reads this file at run time.

export const ISO_METRIC_HOLE_SOURCES = {
  clearance:
    'ISO 273:1979 fine, medium and coarse series, named close, normal and loose; values as printed in the Ames Metric Clearance Hole Chart (ASME B18.2.8), read 2026-12-16',
  tapDrill: 'coarse-thread tap drill sizes as printed in the Ames Metric Tap Drill Chart (Coarse Thread), read 2026-12-16',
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
