// Head sizes for the hole dialog's counterbore and countersink (P4-02). Each value names where it came from; the dialog reads
// this table when a screw size is chosen, and the feature stores the numbers, never a lookup.
//
// Counterbore for a socket head cap screw (M2 to M12), two references opened on 2026-12-16 that agree:
//   - Ames, "Metric Counterbore Hole Dimensions Chart (mm)", https://amesweb.info/Screws/Metric-Counterbore-Hole-Dimensions-Chart.aspx
//     column X (counterbore diameter) and column H (counterbore depth = maximum head height).
//   - Unbrako, "Drill and Counterbore Sizes for Metric Socket Head Cap Screws", catalogue page 83,
//     https://wp.optics.arizona.edu/optomech/wp-content/uploads/sites/53/2016/08/UnBrako-fasteners.pdf
//     the counterbore diameter column (the two agree to 0.01 mm for every size listed).
//   - Head height (depth) also from Misumi, "Metric Socket Head Cap Screws: Dimensions",
//     https://us.misumi-ec.com/blog/metric-socket-head-cap-screws-dimensions/ (maximum head height): agrees with Ames H.
// The depth is the maximum head height, so the head sits flush with the surface. The diameter is the Ames and Unbrako value.
// Where two sources agree there is no difference to choose between, so the larger is not needed. No DIN 974-1 value was
// opened: the counterbore values here are the manufacturer tables above, not DIN 974-1.
//
// Countersink for a countersunk head (ISO 10642), from Roymech, "Socket Head Cap and Countersunk Screws",
// https://www.roymech.co.uk/Useful_Tables/Screws/cap_screws.htm, read 2026-12-16: maximum cone diameter A1 (the countersink
// the head sits in). The Ames and Unbrako "countersink diameter" column is NOT this value: those pages give a hole-edge
// chamfer for socket head screws (M3 3.6 mm, against 6.72 mm for the ISO 10642 cone), so they do not cross-check it. The
// ISO 10642 countersink has no second independent table in the references read on 2026-12-16.
//
// The socket head width (ISO 4762, head diameter maximum, from Roymech and Misumi) is shown beside the counterbore so the
// diameter is chosen wider than the head. It has no M2 or M2.5 value in Roymech; Misumi gives 3.8 and 4.5 mm for those sizes,
// which are not used here because the counterbore sources above do not state a head width.

export const SCREW_HEAD_SOURCE = 'Roymech, Useful Tables: Screws, cap_screws.htm (ISO 4762 and ISO 10642 tables), read 2026-12-16';
export const COUNTERBORE_SOURCE = 'Ames and Unbrako counterbore tables (diameter), Ames and Misumi head heights (depth), read 2026-12-16';

export interface ScrewHead {
  /** ISO 4762 head diameter, maximum (mm). Shown beside a counterbore; a counterbore must be wider than this. */
  readonly socketHeadDiameter?: number;
  /** ISO 10642 maximum cone diameter A1 (mm): the countersink diameter for this screw. */
  readonly countersinkDiameter?: number;
  /** Counterbore diameter (mm), Ames and Unbrako agree. */
  readonly counterboreDiameter?: number;
  /** Counterbore depth (mm), the maximum head height, so the head sits flush. Ames and Misumi agree. */
  readonly counterboreDepth?: number;
}

export const SCREW_HEADS: Readonly<Record<string, ScrewHead>> = {
  M2: { counterboreDiameter: 4.4, counterboreDepth: 2 },
  'M2.5': { counterboreDiameter: 5.4, counterboreDepth: 2.5 },
  M3: { socketHeadDiameter: 5.5, countersinkDiameter: 6.72, counterboreDiameter: 6.5, counterboreDepth: 3 },
  M4: { socketHeadDiameter: 7.0, countersinkDiameter: 8.96, counterboreDiameter: 8.25, counterboreDepth: 4 },
  M5: { socketHeadDiameter: 8.5, countersinkDiameter: 11.2, counterboreDiameter: 9.75, counterboreDepth: 5 },
  M6: { socketHeadDiameter: 10.0, countersinkDiameter: 13.44, counterboreDiameter: 11.25, counterboreDepth: 6 },
  M8: { socketHeadDiameter: 13.0, countersinkDiameter: 17.92, counterboreDiameter: 14.25, counterboreDepth: 8 },
  M10: { socketHeadDiameter: 16.0, countersinkDiameter: 22.4, counterboreDiameter: 17.25, counterboreDepth: 10 },
  M12: { socketHeadDiameter: 18.0, countersinkDiameter: 26.88, counterboreDiameter: 19.25, counterboreDepth: 12 },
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

/** The counterbore a screw size takes: diameter and depth in mm, as expressions. Undefined when no table gives it. */
export function counterboreOf(designation: string): { diameter: string; depth: string } | undefined {
  const head = SCREW_HEADS[designation];
  if (head?.counterboreDiameter === undefined || head.counterboreDepth === undefined) return undefined;
  return { diameter: `${head.counterboreDiameter} mm`, depth: `${head.counterboreDepth} mm` };
}
