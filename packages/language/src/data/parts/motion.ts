// Things that hold motors and make them move something: brackets, hubs, wheels and ball casters. From the drawings that Pololu gives with them.
import type { Cut, LibraryPart, PartTable, XY } from './shape';

const FILES = 'https://www.pololu.com/file/';

/** A slot that stands upright in a plate across y: round ends of `across`, their middles at `low` and `high`. */
const slot = (across: number, x: number, y: number, low: number, high: number, long: number): Cut[] => [
  ...[low, high].map((z): Cut => ({ from: z - across / 2, to: z + across / 2, box: [across, long], lying: 'y', at: [x, y] })),
  { from: low, to: high, box: [across, long], at: [x, y] },
];
const round = (across: number, x: number, y: number, z: number, long: number): Cut => ({ from: z - across / 2, to: z + across / 2, box: [across, long], lying: 'y', at: [x, y] });

interface Angle {
  readonly label: string;
  readonly words: string;
  readonly thick: number;
  /** The foot: across, and how far it goes back from the outside of the upright. */
  readonly foot: XY;
  /** The upright: across and high, with the foot. */
  readonly upright: XY;
  /** The holes of the foot: across, how far back from the outside of the upright, and a slot's size. */
  readonly holes: readonly { readonly at: XY; readonly size: number | XY }[];
  readonly screw: string;
  /** What is cut in the upright, whose middle is at that y. */
  readonly front: (y: number, long: number) => readonly Cut[];
  readonly axis: string;
  readonly file: string;
  readonly note?: string;
  readonly guessed?: string;
}

/** An angle bracket: its foot lies at z = 0 and the motor is behind the upright, which stands along the front, at -y. */
function angle(b: Angle): LibraryPart {
  const front = -b.foot[1] / 2;
  const places = b.holes.map((h): XY => [h.at[0], Number((front + h.at[1]).toFixed(2))]);
  return {
    label: b.label,
    group: 'Motion',
    words: `Pololu angle bracket L-bracket motor mount holder ${b.words}`,
    sits: 'flat',
    solids: [
      { from: 0, to: b.thick, box: b.foot, corner: 2 },
      { from: 0, to: b.upright[1], box: [b.upright[0], b.thick], at: [0, front + b.thick / 2] },
    ],
    cuts: [
      ...b.holes.map((h, i): Cut => ({ from: -1, to: b.thick + 1, at: places[i]!, ...(typeof h.size === 'number' ? { round: h.size } : { box: h.size, corner: Math.min(...h.size) * 0.29 }) })),
      ...b.front(front + b.thick / 2, b.thick + 2),
    ],
    screws: { size: b.screw, at: places },
    note: [`the upright is at the front, its outside at y = ${front}; ${b.axis}`, b.note].filter((x) => x).join('; '),
    source: FILES + b.file,
    guessed: ['its corners are drawn plain', b.guessed].filter((x) => x).join(', '),
  };
}

const row = (count: number, first: number, pitch: number, xs: readonly number[], size: number): { readonly at: XY; readonly size: number }[] =>
  xs.flatMap((x) => Array.from({ length: count }, (_, i) => ({ at: [x, first + i * pitch] as const, size })));
const four = (d: number, h: number, across: number, y: number, long: number): Cut[] => [round(across, -d / 2, y, h, long), round(across, d / 2, y, h, long), round(across, 0, y, h - d / 2, long), round(across, 0, y, h + d / 2, long)];

const BRACKETS: PartTable = {
  'bracket-nema14': angle({
    label: 'Bracket for a NEMA 14 stepper motor (Pololu 2257)', words: 'stepper aluminium', thick: 2, foot: [35, 28], upright: [35, 43], screw: 'M3',
    holes: [-1, 1].flatMap((k) => [{ at: [k * 9.75, 10.5] as const, size: [9.7, 3.2] as const }, { at: [k * 13, 20.25] as const, size: [3.2, 9.7] as const }]),
    front: (y, l) => [...slot(26, 0, y, 23, 25, l), ...[-13, 13].flatMap((x) => [...slot(3.2, x, y, 10, 12, l), ...slot(3.2, x, y, 36, 38, l)])],
    axis: 'the axis of the motor is 23 to 25 high, with 4 slots for M3 at 26 x 26', file: '0J854/2257-dimension-diagram.pdf', guessed: 'one hole and a notch in the middle of its foot are left out',
  }),
  'bracket-nema17': angle({
    label: 'Bracket for a NEMA 17 stepper motor (Pololu 2266)', words: 'stepper aluminium', thick: 3, foot: [41.3, 35], upright: [41.3, 51], screw: 'M4',
    holes: [-1, 1].flatMap((k) => [9.5, 19].map((d) => ({ at: [k * 14.3, d] as const, size: [7.5, 4.3] as const }))),
    front: (y, l) => [...slot(32, 0, y, 28.4, 30.4, l), ...[-15.5, 15.5].flatMap((x) => [...slot(3.2, x, y, 12.9, 14.9, l), ...slot(3.2, x, y, 43.9, 45.9, l)])],
    axis: 'the axis of the motor is 28.4 to 30.4 high, with 4 slots for M3 at 31 x 31', file: '0J785/2266-dimension-diagram.pdf', guessed: 'six more holes and a notch in its foot are left out',
  }),
  'bracket-nema23': angle({
    label: 'Bracket for a NEMA 23 stepper motor (Pololu 2258)', words: 'stepper steel', thick: 3, foot: [60, 65], upright: [65, 65], screw: 'M4',
    holes: [-20, 20].map((x) => ({ at: [x, 33.95] as const, size: [4.3, 46] as const })),
    front: (y, l) => [round(38.1, 0, y, 36, l), ...[-23.55, 23.55].flatMap((x) => [round(5.5, x, y, 12.45, l), round(5.5, x, y, 59.55, l)])],
    axis: 'the axis of the motor is 36 high, with 4 holes for M5 at 47.1 x 47.1', file: '0J858/2258-dimension-diagram.pdf', guessed: 'the ribs at its two sides are left out',
  }),
  'bracket-20d': angle({
    label: 'Bracket for a 20D gear motor (Pololu 1138)', words: 'gearmotor aluminium 20 mm', thick: 1.5, foot: [20, 41.5], upright: [20, 21.5], screw: 'M3',
    holes: row(6, 6.4, 6.35, [0], 3.2), front: (y, l) => [round(7.5, 0, y, 11.5, l), ...four(15, 11.5, 2.9, y, l)],
    axis: 'the axis of the motor is 11.5 high, with 4 holes for M2.5 on a circle of 15', file: '0J724/1138-bracket-dimensions.pdf', guessed: 'the half round notches along its foot are left out',
  }),
  'bracket-25d': angle({
    label: 'Bracket for a 25D gear motor (Pololu 2676)', words: 'gearmotor aluminium 25 mm', thick: 2, foot: [25, 52], upright: [25, 27], screw: 'M3',
    holes: row(7, 6.4, 6.35, [0], 3.3), front: (y, l) => [round(7.5, 0, y, 14.5, l), ...four(17, 14.5, 3.3, y, l)],
    axis: 'the axis of the motor is 14.5 high, with 4 holes for M3 on a circle of 17', file: '0J825/2676-bracket-dimensions.pdf', guessed: 'the half round notches along its foot are left out',
  }),
  'bracket-37d': angle({
    label: 'Bracket for a 37D gear motor (Pololu 1084)', words: 'gearmotor aluminium 37 mm', thick: 2, foot: [37.6, 51.2], upright: [37.6, 39.6], screw: 'M3',
    holes: row(7, 8.4, 6.35, [-15.6, 15.6], 3.2),
    front: (y, l) => [...slot(13.2, 0, y, 13.8, 27.8, l), round(3.3, -15.5, y, 20.8, l), round(3.3, 15.5, y, 20.8, l), ...[-7.75, 7.75].flatMap((x) => [round(3.3, x, y, 7.38, l), round(3.3, x, y, 34.22, l)])],
    axis: 'the axis of the motor is 20.8 high, with 6 holes for M3 on a circle of 31, and its shaft, which is not in its middle, comes through a slot 13.2 wide', file: '0J764/1084-bracket-dimensions.pdf',
  }),
  'bracket-sharp-sensor': {
    ...angle({
      label: 'Bracket for a Sharp distance sensor (Pololu 2677)', words: 'infrared IR range GP2Y0A21 aluminium', thick: 0.8, foot: [13, 10.7], upright: [13, 46.4], screw: 'M3',
      holes: [-3.25, 3.25].map((x) => ({ at: [x, 7.4] as const, size: 3.2 })), front: (y, l) => [round(3.2, 0, y, 5.7, l), round(3.2, 0, y, 42.7, l)],
      axis: 'its two holes for the sensor are 5.7 and 42.7 high', file: '0J831/2677-dimension-diagram.pdf', guessed: 'its top is a little narrower than drawn',
    }),
    group: 'Hardware',
  },
  'bracket-servo': {
    label: 'Bracket for a standard servo (Pololu 3435)',
    group: 'Motion',
    words: 'Pololu servo mount holder clamp standard size 40 mm',
    sits: 'flat',
    solids: [
      { from: 20.3, to: 22.5, box: [45.1, 23.9] }, { from: 20.3, to: 22.5, box: [54, 3], at: [0, 10.45] },
      ...[-1, 1].flatMap((k) => [{ from: 0, to: 22.4, box: [2.2, 19.1] as const, at: [k * 21.45, 0] as const }, { from: 0, to: 2.2, box: [8.5, 8.5] as const, corner: 2.4, at: [k * 25.5, -2.85] as const }]),
    ],
    cuts: [-1, 1].map((k) => ({ from: -1, to: 3, round: 3.3, at: [k * 25.5, -2.85] as const })),
    screws: { size: 'M3', at: [[-25.5, -2.85], [25.5, -2.85]] },
    note: 'the servo lies under it, in a room 40.7 long and 20.3 high',
    source: `${FILES}0J1580/mounting-bracket-for-standard-size-servos-dimensions.pdf`,
    guessed: 'its clips, the slope of its top and the exact place of its walls',
  },
};

/** A round hub with a screw at its side, and threads round its bore. */
function hub(label: string, across: number, wide: number, boss: XY | undefined, thread: string, hole: number, circle: number, count: number, file: string): LibraryPart {
  const at = Array.from({ length: count }, (_, i): XY => [Number(((circle / 2) * Math.cos((2 * Math.PI * i) / count)).toFixed(2)), Number(((circle / 2) * Math.sin((2 * Math.PI * i) / count)).toFixed(2))]);
  const high = 5 + (boss?.[1] ?? 0);
  return {
    label, group: 'Motion', words: `Pololu mounting hub coupling flange wheel arm shaft adapter aluminium ${across} mm`, sits: 'flat',
    solids: [{ from: 0, to: 5, round: wide }, ...(boss ? [{ from: 4.9, to: high, round: boss[0] }] : [])],
    cuts: [{ from: -1, to: high + 1, round: across, at: [0, 0] }, ...at.map((p) => ({ from: -1, to: 6, round: hole, at: p }))],
    screws: { size: thread, at, into: 'part' },
    bore: { across, deep: high },
    note: 'what turns with it lies against it at z = 0; a set screw at its side holds the shaft',
    source: FILES + file,
    guessed: 'the hole of its set screw is left out',
  };
}

const HUBS: PartTable = {
  'hub-4mm': hub('Mounting hub for a 4 mm shaft (Pololu 1997)', 4, 19, undefined, 'M3', 3, 12.7, 4, '0J663/1997-4mm-m3-hub-dimensions.pdf'),
  'hub-5mm': hub('Mounting hub for a 5 mm shaft (Pololu 1998)', 5, 19, undefined, 'M3', 3, 12.7, 4, '0J665/1998-5mm-m3-hub-dimensions.pdf'),
  'hub-6mm': hub('Mounting hub for a 6 mm shaft (Pololu 1999)', 6, 25.4, [12, 4.2], 'M3', 3, 19, 6, '0J667/1999-6mm-m3-hub-dimensions.pdf'),
};

/** A wheel that is pushed on a shaft with a flat. Its hub comes first, at z = 0, on the side of the motor. */
const wheel = (item: string, name: number, across: number, wide: number, hubWide: number, high: number, flat: number, holes?: { readonly circle: number; readonly count: number }): LibraryPart => {
  const at = Array.from({ length: holes?.count ?? 0 }, (_, i): XY => [Number((((holes!.circle) / 2) * Math.cos((2 * Math.PI * i) / holes!.count)).toFixed(2)), Number((((holes!.circle) / 2) * Math.sin((2 * Math.PI * i) / holes!.count)).toFixed(2))]);
  return {
    label: `Wheel ${name} mm for a 3 mm shaft (Pololu ${item})`, group: 'Motion', words: 'Pololu wheel tyre tire robot micro metal gearmotor N20 D-shaft', sits: 'flat',
    solids: [{ from: high - wide, to: high, round: across }, { from: 0, to: high - wide + 0.1, round: hubWide }],
    cuts: [{ from: -1, to: high + 1, round: 3.1, at: [0, 0] }, ...at.map((p) => ({ from: -1, to: high + 1, round: 3.1, at: p }))],
    bore: { across: 3, deep: high, flat },
    note: `its tyre is ${wide} wide${at.length > 0 ? `; ${at.length} holes of 3.1 on a circle of ${holes!.circle}` : ''}; sold in pairs`,
    source: `${FILES}0J1708/pololu-wheel-dimensions.pdf`,
    guessed: 'its spokes are drawn as a full disc and its bore without the flat',
  };
};

const WHEELS: PartTable = {
  'wheel-32mm': wheel('1087', 32, 31, 6.6, 7, 8.6, 2.4),
  'wheel-40mm': wheel('1452', 40, 40, 6.6, 6.8, 8.6, 2.4),
  'wheel-60mm': wheel('1420', 60, 60, 8, 6.6, 11, 2.5, { circle: 12.7, count: 2 }),
  'wheel-70mm': wheel('1425', 70, 70, 8, 6.6, 11, 2.5, { circle: 12.7, count: 2 }),
  'wheel-80mm': wheel('1430', 80, 80, 10, 6.6, 11.8, 2.5, { circle: 19.1, count: 6 }),
  'wheel-90mm': wheel('1435', 90, 90, 10, 6.6, 11.8, 2.5, { circle: 19.1, count: 6 }),
};

const caster = (label: string, solids: LibraryPart['solids'], size: string, hole: number, deep: number, at: readonly XY[], file: string, guessed: string): LibraryPart => ({
  label, group: 'Motion', words: 'Pololu ball caster castor roller robot third wheel', sits: 'flat', solids,
  cuts: at.map((p) => ({ from: -1, to: deep, round: hole, at: p })), screws: { size, at },
  note: 'it is screwed under the robot and its ball rolls on the floor; the kit has plates to make it higher', source: FILES + file, guessed,
});
const CASTERS: PartTable = {
  'ball-caster-3-8': caster('Ball caster, 3/8 inch ball (Pololu 950, 951)', [{ from: 0, to: 1.5, box: [19.1, 5.6], corner: 1.6 }, { from: 0, to: 7.5, round: 12.1 }, { from: 0.6, to: 10.1, round: 9.5, dome: true }], 'M2', 2.3, 2.5, [[-6.75, 0], [6.75, 0]], '0J1636/pololu-ball-caster-with-0-375in-ball.pdf', 'how high its housing is'),
  'ball-caster-3-4': caster('Ball caster, 3/4 inch ball (Pololu 954)', [{ from: 0, to: 17.2, round: 22.2 }, { from: 3.3, to: 22.4, round: 19.1, dome: true }], 'M2', 2.4, 3, [[0, -3.05], [0, 3.05]], '0J1642/pololu-ball-caster-with-0-750in-plastic-ball.pdf', 'the openings in its housing are left out'),
  'ball-caster-1': caster('Ball caster, 1 inch ball (Pololu 2691)', [{ from: 0, to: 8.8, round: 34 }, { from: 8.7, to: 20, round: 34, top: 28 }, { from: 3.6, to: 29, round: 25.4, dome: true }], 'M3', 3.2, 3, [[0, -7], [6.06, 3.5], [-6.06, 3.5]], '0J895/2691-dimensions.pdf', 'how high and how round the upper part of its housing is'),
};

export const MOTION: PartTable = { ...BRACKETS, ...HUBS, ...WHEELS, ...CASTERS };
