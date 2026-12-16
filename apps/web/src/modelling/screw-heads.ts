// Head sizes for the hole dialog's countersink (P4-02). The values are read from one engineering reference, opened on
// 2026-12-16: Roymech, "Socket Head Cap and Countersunk Screws", https://www.roymech.co.uk/Useful_Tables/Screws/cap_screws.htm,
// with two tables in it:
//   ISO 4762 (hexagon socket head cap screws), head diameter A, maximum: the socket head's width.
//   ISO 10642 (hexagon socket countersunk head screws), maximum cone diameter A1 (the countersink the head sits in), in mm.
// The reference lists M3 to M24 for ISO 4762 and M3 to M20 for ISO 10642. It gives no M2 or M2.5 value, so those sizes have
// none here, and the dialog leaves the field for the user to fill in.
//
// Counterbores: no reference opened gave the counterbore diameter or depth of DIN 974-1 (or a manufacturer's counterbore
// table), so no counterbore value is set. The user types both. The socket head width above is shown beside the counterbore
// field, so the diameter can be chosen wider than the head.
// Cross-check: a second independent table for the same ISO 4762 and ISO 10642 values was not found in the open references
// that could be read on 2026-12-16. The values are single-sourced until one is added.
// The dialog reads this table when a screw size is chosen; the feature stores the numbers, never a lookup.

export const SCREW_HEAD_SOURCE = 'Roymech, Useful Tables: Screws, cap_screws.htm (ISO 4762 and ISO 10642 tables), read 2026-12-16';

export interface ScrewHead {
  /** ISO 4762 head diameter, maximum (mm). Shown beside a counterbore; a counterbore must be wider than this. */
  readonly socketHeadDiameter?: number;
  /** ISO 10642 maximum cone diameter A1 (mm): the countersink diameter for this screw. */
  readonly countersinkDiameter?: number;
}

export const SCREW_HEADS: Readonly<Record<string, ScrewHead>> = {
  M2: {},
  'M2.5': {},
  M3: { socketHeadDiameter: 5.5, countersinkDiameter: 6.72 },
  M4: { socketHeadDiameter: 7.0, countersinkDiameter: 8.96 },
  M5: { socketHeadDiameter: 8.5, countersinkDiameter: 11.2 },
  M6: { socketHeadDiameter: 10.0, countersinkDiameter: 13.44 },
  M8: { socketHeadDiameter: 13.0, countersinkDiameter: 17.92 },
  M10: { socketHeadDiameter: 16.0, countersinkDiameter: 22.4 },
  M12: { socketHeadDiameter: 18.0, countersinkDiameter: 26.88 },
};

/** The countersink angle of a countersunk head, in degrees (ISO 10642 heads are 90 degrees). */
export const COUNTERSINK_ANGLE_DEG = 90;

/** The socket head width of a screw size, in mm, or undefined when no reference gives it. */
export function socketHeadWidthOf(designation: string): number | undefined {
  return SCREW_HEADS[designation]?.socketHeadDiameter;
}

/** The countersink a screw size takes: diameter in mm and angle in degrees, as expressions. Undefined when none is given. */
export function countersinkOf(designation: string): { diameter: string; angle: string } | undefined {
  const d = SCREW_HEADS[designation]?.countersinkDiameter;
  return d === undefined ? undefined : { diameter: `${d} mm`, angle: `${COUNTERSINK_ANGLE_DEG} deg` };
}
