// Head sizes for the hole dialog's counterbore and countersink (P4-02). The values are copied from two tables of the
// FreeCAD Fasteners workbench, opened on 2026-12-16 from the repository shaise/FreeCAD_FastenersWB:
//   FsData/iso4762def.csv  ISO 4762 socket head cap screws: dk_max (head diameter) and k (head height), in mm.
//   FsData/iso10642def.csv ISO 10642 countersunk socket screws: csh_diam (head diameter), in mm, for a 90 degree head.
// That repository is licensed under the GNU LGPL 2.1; only the numbers are used here, and the source is named so they can
// be checked against the purchased standard. A counterbore takes the head's diameter and its height as the depth (the
// head sits flush). Clearance is not added: a user who needs it types it, and the dialog says when a value was typed.
// The dialog reads this table when a screw size is chosen; the feature stores the numbers, never a lookup.

export const SCREW_HEAD_SOURCE = 'FreeCAD Fasteners workbench (shaise/FreeCAD_FastenersWB), FsData/iso4762def.csv and FsData/iso10642def.csv, LGPL-2.1, read 2026-12-16';

export interface ScrewHead {
  /** Socket head cap screw head diameter, dk_max (ISO 4762), mm. */
  readonly socketDiameter: number;
  /** Socket head cap screw head height, k (ISO 4762), mm. Used as the counterbore depth. */
  readonly socketHeight: number;
  /** Countersunk head diameter, csh_diam (ISO 10642), mm, for a 90 degree countersink. */
  readonly countersinkDiameter: number;
}

export const SCREW_HEADS: Readonly<Record<string, ScrewHead>> = {
  M2: { socketDiameter: 3.8, socketHeight: 2.0, countersinkDiameter: 3.9 },
  'M2.5': { socketDiameter: 4.5, socketHeight: 2.5, countersinkDiameter: 4.9 },
  M3: { socketDiameter: 5.5, socketHeight: 3.0, countersinkDiameter: 6.0 },
  M4: { socketDiameter: 7.0, socketHeight: 4.0, countersinkDiameter: 8.0 },
  M5: { socketDiameter: 8.5, socketHeight: 5.0, countersinkDiameter: 10.0 },
  M6: { socketDiameter: 10.0, socketHeight: 6.0, countersinkDiameter: 12.0 },
  M8: { socketDiameter: 13.0, socketHeight: 8.0, countersinkDiameter: 16.0 },
  M10: { socketDiameter: 16.0, socketHeight: 10.0, countersinkDiameter: 20.5 },
  M12: { socketDiameter: 18.0, socketHeight: 12.0, countersinkDiameter: 25.0 },
};

/** The countersink angle of a countersunk head, in degrees (ISO 10642 heads are 90 degrees). */
export const COUNTERSINK_ANGLE_DEG = 90;

/** The head values a screw size gives for a counterbore: diameter and depth, as expressions in mm. */
export function counterboreOf(designation: string): { diameter: string; depth: string } | undefined {
  const h = SCREW_HEADS[designation];
  return h ? { diameter: `${h.socketDiameter} mm`, depth: `${h.socketHeight} mm` } : undefined;
}

/** The head values a screw size gives for a countersink: diameter in mm and angle in degrees, as expressions. */
export function countersinkOf(designation: string): { diameter: string; angle: string } | undefined {
  const h = SCREW_HEADS[designation];
  return h ? { diameter: `${h.countersinkDiameter} mm`, angle: `${COUNTERSINK_ANGLE_DEG} deg` } : undefined;
}
