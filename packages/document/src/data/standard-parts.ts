// Screws, nuts, washers and ball bearings that are bought, not made. Sizes in millimetres, as plain data.
//
// Read on 2026-12-24. Screw heads: DIN EN ISO 4762 (socket), DIN EN ISO 4017 (hex) and DIN 10642:2020 (countersunk) as printed on
// fasten.it. The countersunk head is the largest one (dk max, k max): its real rim is up to about 1.2 mm smaller on M3 and 3.8 mm on M12.
// Nuts: ISO 4032, largest width and height; M3 to M10 agreed with the Wermac chart, the height of M12 and all of M2 and M2.5 are from
// general knowledge and were not found in a source. Washers: ISO 7089, M3 to M12 agreed with the JC Fasteners datasheet (nominal
// thickness); M2 and M2.5 were not found in a source. Bearings: bore, outside and width as listed by RS Components, McMaster-Carr
// and Central Surplus. For 688 sources differ (4 or 5 mm wide): 5 mm is the shielded kind, as igus lists it.
// Confirm the values against the purchased standard before a safety-critical use.

export type ScrewHead = 'socket' | 'hex' | 'countersunk';
export type StandardPartKind = 'screw' | 'nut' | 'washer' | 'bearing';

export interface MetricSet {
  /** Thread diameter. */
  readonly d: number;
  /** Socket head: diameter, height, and the width of its key. */
  readonly socket: { readonly across: number; readonly high: number; readonly key: number };
  /** Hex head: width across the flats, and height. */
  readonly hex: { readonly across: number; readonly high: number };
  /** Countersunk head, 90 degrees: diameter at the top, height, and the width of its key. */
  readonly countersunk: { readonly across: number; readonly high: number; readonly key: number };
  /** Nut: width across the flats, and height. */
  readonly nut: { readonly across: number; readonly high: number };
  /** Washer: hole, outside, thickness. */
  readonly washer: { readonly bore: number; readonly across: number; readonly high: number };
}

const set = (d: number, socket: readonly [number, number, number], hex: readonly [number, number], sunk: readonly [number, number, number], nut: readonly [number, number], washer: readonly [number, number, number]): MetricSet => ({
  d,
  socket: { across: socket[0], high: socket[1], key: socket[2] },
  hex: { across: hex[0], high: hex[1] },
  countersunk: { across: sunk[0], high: sunk[1], key: sunk[2] },
  nut: { across: nut[0], high: nut[1] },
  washer: { bore: washer[0], across: washer[1], high: washer[2] },
});

export const METRIC_SETS: Readonly<Record<string, MetricSet>> = {
  M2: set(2, [3.8, 2, 1.5], [4, 1.4], [4.7, 1.35, 1.3], [4, 1.6], [2.2, 5, 0.3]),
  'M2.5': set(2.5, [4.5, 2.5, 2], [5, 1.7], [5.88, 1.69, 1.5], [5, 2], [2.7, 6, 0.5]),
  M3: set(3, [5.5, 3, 2.5], [5.5, 2], [6.72, 1.86, 2], [5.5, 2.4], [3.2, 7, 0.5]),
  M4: set(4, [7, 4, 3], [7, 2.8], [8.96, 2.48, 2.5], [7, 3.2], [4.3, 9, 0.8]),
  M5: set(5, [8.5, 5, 4], [8, 3.5], [11.2, 3.1, 3], [8, 4.7], [5.3, 10, 1]),
  M6: set(6, [10, 6, 5], [10, 4], [13.44, 3.72, 4], [10, 5.2], [6.4, 12, 1.6]),
  M8: set(8, [13, 8, 6], [13, 5.3], [17.92, 4.96, 5], [13, 6.8], [8.4, 16, 1.6]),
  M10: set(10, [16, 10, 8], [16, 6.4], [22.4, 6.2, 6], [16, 8.4], [10.5, 20, 2]),
  M12: set(12, [18, 12, 10], [18, 7.5], [26.88, 7.44, 8], [18, 10.8], [13, 24, 2.5]),
};

export interface BallBearing {
  readonly bore: number;
  readonly outside: number;
  readonly width: number;
}

const ball = (bore: number, outside: number, width: number): BallBearing => ({ bore, outside, width });

export const BALL_BEARINGS: Readonly<Record<string, BallBearing>> = {
  '623': ball(3, 10, 4),
  '624': ball(4, 13, 5),
  '625': ball(5, 16, 5),
  '626': ball(6, 19, 6),
  '608': ball(8, 22, 7),
  '688': ball(8, 16, 5),
  '6000': ball(10, 26, 8),
  '6001': ball(12, 28, 8),
  '6200': ball(10, 30, 9),
  '6201': ball(12, 32, 10),
};

/** The sizes there are of a kind of part. */
export function standardSizes(part: StandardPartKind): readonly string[] {
  return Object.keys(part === 'bearing' ? BALL_BEARINGS : METRIC_SETS);
}

const STANDARD = { socket: 'ISO 4762', hex: 'ISO 4017', countersunk: 'ISO 10642' } as const;
const HEAD = { socket: 'socket head', hex: 'hex head', countersunk: 'countersunk' } as const;

/** What to ask for in a shop: "M5 x 16 socket head screw, ISO 4762". */
export function shopName(part: StandardPartKind, size: string, head: ScrewHead = 'socket', length?: number): string {
  if (part === 'screw') return `${size} x ${length === undefined ? '?' : Number(length.toFixed(2))} ${HEAD[head]} screw, ${STANDARD[head]}`;
  if (part === 'nut') return `${size} nut, ISO 4032`;
  if (part === 'washer') return `${size} washer, ISO 7089`;
  const b = BALL_BEARINGS[size];
  return `${size} ball bearing${b ? `, ${b.bore} x ${b.outside} x ${b.width} mm` : ''}`;
}
