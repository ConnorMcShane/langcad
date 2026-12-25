// Screws, nuts, washers, ball bearings, motors and threaded inserts that are bought, not made. Sizes in millimetres, as plain data.
//
// Read on 2026-12-24. Screw heads: DIN EN ISO 4762 (socket), DIN EN ISO 4017 (hex) and DIN 10642:2020 (countersunk) as printed on
// fasten.it. The countersunk head is the largest one (dk max, k max): its real rim is up to about 1.2 mm smaller on M3 and 3.8 mm on M12.
// Nuts: ISO 4032, largest width and height; M3 to M10 agreed with the Wermac chart, the height of M12 and all of M2 and M2.5 are from
// general knowledge and were not found in a source. Washers: ISO 7089, M3 to M12 agreed with the JC Fasteners datasheet (nominal
// thickness); M2 and M2.5 were not found in a source. Bearings: bore, outside and width as listed by RS Components, McMaster-Carr
// and Central Surplus. For 688 sources differ (4 or 5 mm wide): 5 mm is the shielded kind, as igus lists it.
// Motors, read on 2026-12-24. NEMA 17 and 23: flange, holes, pilot and shaft from kapycad.com (which names Nippon Pulse PR42, the NEMA
// table and Pololu 2267), holes and shaft agree with the RepRap wiki, 38 mm long from Pololu 2267. 28BYJ-48: the same page, from the
// Fulling datasheet. SG90: the drawing of Luxorparts 87897; its tabs, its boss and the place of its shaft were measured off that drawing,
// and copies of this servo differ by some tenths. From general knowledge, not found in a source: how far a NEMA shaft stands out, the
// length of a NEMA 23, the ears, boss and wire box of the 28BYJ-48, and the thickness of the SG90's shaft. The MG996R and the N20 are left
// out: no datasheet was found that gives the distance of their holes.
// Threaded inserts of brass, melted into printed plastic, read on 2026-12-24: length, outside and hole of the kind CNC Kitchen sells, as
// listed by Qidi (qidi3d.com, heat-set inserts guide). The hole is narrower than the insert on purpose. Other makes differ by some tenths.
// Hole 1 mm deeper than the insert, and 1.6 mm of wall round it: the DigiKey FreeCAD tutorial. M2.5 and M6 are left out: no source gave
// all three sizes of one insert.
// Confirm the values against the purchased standard before a safety-critical use.

import { MORE_MOTORS } from './motors';
import { PART_LIBRARY } from './part-library';

export type ScrewHead = 'socket' | 'hex' | 'countersunk';
/** `part` is anything from the library (part-library.ts). */
export type StandardPartKind = 'screw' | 'nut' | 'washer' | 'bearing' | 'motor' | 'insert' | 'part';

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

/** Lengths of screws that shops have (mm). */
export const SCREW_LENGTHS: readonly number[] = [4, 5, 6, 8, 10, 12, 16, 20, 25, 30, 35, 40, 45, 50, 55, 60, 70, 80, 90, 100];

export interface BallBearing {
  readonly bore: number;
  readonly outside: number;
  readonly width: number;
  /** A rim at one end, wider than its hole, which keeps it from going through. `width` counts it. */
  readonly flange?: { readonly across: number; readonly high: number };
}

const ball = (bore: number, outside: number, width: number): BallBearing => ({ bore, outside, width });
const flanged = (bore: number, outside: number, width: number, across: number, high: number): BallBearing => ({ bore, outside, width, flange: { across, high } });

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
  // Read on 2026-12-24 from the table of igus (igus.co.uk/ball-bearings/wiki/ball-bearing-dimension-table). The 685 is left out: there it is 3 wide,
  // the open kind, and the shielded kind that shops sell is wider.
  '633': ball(3, 13, 5), '684': ball(4, 9, 4), '694': ball(4, 11, 4), '604': ball(4, 12, 4), '634': ball(4, 16, 5), '695': ball(5, 13, 4),
  '605': ball(5, 14, 5), '635': ball(5, 19, 6), '686': ball(6, 13, 5), '696': ball(6, 15, 5), '606': ball(6, 17, 6), '636': ball(6, 22, 7),
  '687': ball(7, 14, 5), '697': ball(7, 17, 5), '607': ball(7, 19, 6), '627': ball(7, 22, 7), '698': ball(8, 19, 6), '628': ball(8, 24, 8),
  '689': ball(9, 17, 5), '699': ball(9, 20, 6), '609': ball(9, 24, 7), '629': ball(9, 26, 8), '6800': ball(10, 19, 5), '6900': ball(10, 22, 6),
  '6300': ball(10, 35, 11), '6701': ball(12, 18, 4), '6801': ball(12, 21, 5), '6901': ball(12, 24, 6), '6301': ball(12, 37, 12),
  '6702': ball(15, 21, 4), '6802': ball(15, 24, 5), '6902': ball(15, 28, 7), '6002': ball(15, 32, 9), '6202': ball(15, 35, 11),
  '6302': ball(15, 42, 13), '6703': ball(17, 23, 4), '6803': ball(17, 26, 5), '6903': ball(17, 30, 7), '6003': ball(17, 35, 10),
  '6203': ball(17, 40, 12), '6303': ball(17, 47, 14), '6704': ball(20, 27, 4), '6804': ball(20, 32, 7), '6904': ball(20, 37, 9),
  '6004': ball(20, 42, 12), '6204': ball(20, 47, 14), '6705': ball(25, 32, 4), '6805': ball(25, 37, 7), '6905': ball(25, 42, 9),
  '6005': ball(25, 47, 12), '6205': ball(25, 52, 15), '6706': ball(30, 37, 4), '6806': ball(30, 42, 7), '6906': ball(30, 47, 9),
  '6006': ball(30, 55, 13), '6206': ball(30, 62, 16), '6707': ball(35, 44, 5), '6807': ball(35, 47, 7), '6907': ball(35, 55, 10),
  '6708': ball(40, 50, 6), '6808': ball(40, 52, 7), '6908': ball(40, 62, 12), '6810': ball(50, 65, 7),
  // With a flange, the shielded kind (ZZ). Read on 2026-12-25 from the page of each at NSK, such as nsk.com/engineering/f608zz-esm-md-wf.html.
  F608: flanged(8, 22, 7, 25, 1.5), F623: flanged(3, 10, 4, 11.5, 1), F624: flanged(4, 13, 5, 15, 1), F625: flanged(5, 16, 5, 18, 1), F626: flanged(6, 19, 6, 22, 1.5),
  F685: flanged(5, 11, 5, 12.5, 1), F686: flanged(6, 13, 5, 15, 1.1), F688: flanged(8, 16, 5, 18, 1.1), F694: flanged(4, 11, 4, 12.5, 1), F695: flanged(5, 13, 4, 15, 1),
  F696: flanged(6, 15, 5, 17, 1.2), F698: flanged(8, 19, 6, 22, 1.5), MF105: flanged(5, 10, 4, 11.6, 0.8),
};

export interface Motor {
  readonly label: string;
  /** Other words people use for it. */
  readonly words?: string;
  /** The shaft: diameter, how far it stands out of the mounting face, and how deep its flat is. It is drawn round. */
  readonly shaft: { readonly across: number; readonly high: number; readonly flat: number };
  /** The screw holes: diameter, and their places from the shaft. `deep` is for holes that end inside the motor. */
  readonly holes: { readonly across: number; readonly deep?: number; readonly at: readonly (readonly [number, number])[] };
  /** Its usual length behind the mounting face, when the maker offers several. */
  readonly length?: number;
  /** What it is made of, from the shaft and the mounting face: boxes and cylinders. `to: 'back'` ends where the motor does. */
  readonly solids: readonly ({ readonly from: number | 'back'; readonly to: number } & (
    | { readonly box: readonly [number, number]; readonly at?: readonly [number, number]; readonly corner?: number }
    | { readonly round: number; readonly at?: readonly [number, number] }
  ))[];
  /** What to leave room for, in words. */
  readonly room: string;
  /**
   * The openings of a wall it is screwed to, from the shaft, with a little room. `shaft: 'through'`: its mounting face lies on the wall and
   * the shaft goes through. `'away'`: its tabs lie on the wall, its body goes in, and the shaft stands out; with a round opening
   * the whole motor stands on the wall, screwed from the other side, and only the end of its shaft goes in.
   */
  readonly mount: { readonly shaft: 'through' | 'away'; readonly screws: number } & ({ readonly round: number } | { readonly box: readonly [number, number]; readonly at: readonly [number, number] });
}

const square = (d: number): (readonly [number, number])[] => [[d / 2, d / 2], [-d / 2, d / 2], [-d / 2, -d / 2], [d / 2, -d / 2]];

export const MOTORS: Readonly<Record<string, Motor>> = {
  NEMA17: {
    label: 'NEMA 17 stepper motor',
    shaft: { across: 5, high: 24, flat: 0.5 },
    holes: { across: 3, deep: 4.5, at: square(31) },
    length: 38,
    solids: [{ from: 'back', to: 0, box: [42.3, 42.3], corner: 4 }, { from: -1, to: 2, round: 22 }],
    room: '42.3 square, 4 holes M3 at (+-15.5, +-15.5) and 4.5 deep, pilot 22 x 2, shaft 5 x 24',
    mount: { shaft: 'through', round: 22.4, screws: 3.4 },
  },
  NEMA23: {
    label: 'NEMA 23 stepper motor',
    shaft: { across: 6.35, high: 21, flat: 0.5 },
    holes: { across: 5, at: square(47.14) },
    length: 56,
    solids: [{ from: -5, to: 0, box: [56.4, 56.4], corner: 3 }, { from: 'back', to: -4, box: [56.4, 56.4], corner: 17 }, { from: -1, to: 1.6, round: 38.1 }],
    room: '56.4 square, 4 holes of 5 through its flange at (+-23.57, +-23.57), pilot 38.1 x 1.6, shaft 6.35 x 21',
    mount: { shaft: 'through', round: 38.5, screws: 5.3 },
  },
  '28BYJ-48': {
    label: '28BYJ-48 geared stepper motor',
    shaft: { across: 5, high: 10, flat: 1 },
    holes: { across: 4.2, at: [[17.5, -8], [-17.5, -8]] },
    solids: [{ from: -19, to: 0, round: 28, at: [0, -8] }, { from: -1, to: 0, box: [35, 7], at: [0, -8] }, { from: -1, to: 0, round: 7, at: [17.5, -8] }, { from: -1, to: 0, round: 7, at: [-17.5, -8] }, { from: -18, to: -1, box: [14.6, 17], at: [0, -16.5] }, { from: -1, to: 1.5, round: 9 }],
    room: 'body 28 x 19 with its middle at (0, -8), 2 holes of 4.2 at (+-17.5, -8), boss 9 x 1.5, shaft 5 x 10',
    mount: { shaft: 'through', round: 9.4, screws: 4.3 },
  },
  SG90: {
    label: 'SG90 micro servo',
    shaft: { across: 4.8, high: 11.1, flat: 0.3 },
    holes: { across: 2, at: [[19.5, 0], [-8.5, 0]] },
    solids: [{ from: -15.6, to: 2.4, box: [22.8, 12.4], at: [5.5, 0] }, { from: 0, to: 2.5, box: [32, 12.4], at: [5.5, 0] }, { from: 2, to: 6.7, round: 11.8 }],
    room: 'it sits on its tabs, its body goes through a hole of 22.8 x 12.4 with its middle at (5.5, 0) and 15.6 deep, 2 screw holes at (19.5, 0) and (-8.5, 0), shaft 4.8, its end 11.1 above',
    // Its screws cut their own thread.
    mount: { shaft: 'away', box: [23.2, 12.8], at: [5.5, 0], screws: 1.6 },
  },
  ...MORE_MOTORS,
};

export interface ThreadedInsert {
  /** Thread diameter: the bolt that goes in. */
  readonly d: number;
  readonly length: number;
  readonly outside: number;
  /** The hole to print for it, narrower than its outside: the hot insert melts its way in and the plastic holds it. */
  readonly hole: number;
}

export const THREADED_INSERTS: Readonly<Record<string, ThreadedInsert>> = {
  M2: { d: 2, length: 3, outside: 3.6, hole: 3.2 },
  M3: { d: 3, length: 5.7, outside: 4.6, hole: 4 },
  M4: { d: 4, length: 8.1, outside: 6.3, hole: 5.7 },
  M5: { d: 5, length: 9.5, outside: 7.1, hole: 6.5 },
};
/** How much deeper than the insert its hole is, for the plastic that it pushes down, and the least wall round it (mm). */
export const INSERT_ROOM = { below: 1, wall: 1.6 } as const;

/** The bearings whose sizes are in the language reference. The others are found with the search. */
export const TAUGHT_BEARINGS: readonly string[] = ['608', '623', '624', '625', '626', '688', '6000', '6001', '6200', '6201'];

/** The motors whose sizes are in the language reference. The others are found with the search. */
export const TAUGHT_MOTORS = ['NEMA17', 'NEMA23', '28BYJ-48', 'SG90'] as const;

/** The motor a name means: "NEMA 17" and "nema17" are the same. */
export function motorNamed(size: string): string | undefined {
  const plain = (x: string): string => x.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return Object.keys(MOTORS).find((k) => plain(k) === plain(size));
}

/** The sizes there are of a kind of part. */
export function standardSizes(part: StandardPartKind): readonly string[] {
  // The common ones first: names that are numbers would come in the order of their number.
  if (part === 'bearing') return [...TAUGHT_BEARINGS, ...Object.keys(BALL_BEARINGS).filter((k) => !TAUGHT_BEARINGS.includes(k))];
  return Object.keys(part === 'part' ? PART_LIBRARY : part === 'motor' ? MOTORS : part === 'insert' ? THREADED_INSERTS : METRIC_SETS);
}

const STANDARD = { socket: 'ISO 4762', hex: 'ISO 4017', countersunk: 'ISO 10642' } as const;
const HEAD = { socket: 'socket head', hex: 'hex head', countersunk: 'countersunk' } as const;

/** What to ask for in a shop: "M5 x 16 socket head screw, ISO 4762". */
export function shopName(part: StandardPartKind, size: string, head: ScrewHead = 'socket', length?: number): string {
  if (part === 'screw') return `${size} x ${length === undefined ? '?' : Number(length.toFixed(2))} ${HEAD[head]} screw, ${STANDARD[head]}`;
  if (part === 'nut') return `${size} nut, ISO 4032`;
  if (part === 'washer') return `${size} washer, ISO 7089`;
  if (part === 'part') return PART_LIBRARY[size]?.label ?? size;
  if (part === 'motor') {
    const m = MOTORS[size];
    return m ? `${m.label}${m.length === undefined ? '' : `, ${Number((length ?? m.length).toFixed(2))} mm long`}` : size;
  }
  if (part === 'insert') {
    const s = THREADED_INSERTS[size];
    return `${size} brass heat-set insert${s ? `, ${s.length} mm long, ${s.outside} mm outside` : ''}`;
  }
  const b = BALL_BEARINGS[size];
  return `${size} ball bearing${b ? `${b.flange ? ' with a flange' : ''}, ${b.bore} x ${b.outside} x ${b.width} mm` : ''}`;
}

/** The shaft of a bought part, for a wheel or a knob: of a motor, or of a control from the library. */
export function shaftOf(f: { readonly part: StandardPartKind; readonly size: string }): Motor['shaft'] | undefined {
  return f.part === 'motor' ? MOTORS[f.size]?.shaft : f.part === 'part' ? PART_LIBRARY[f.size]?.shaft : undefined;
}
