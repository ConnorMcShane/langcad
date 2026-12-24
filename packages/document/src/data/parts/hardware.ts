// Small hardware: standoffs with a metric thread, magnets, a nut for a lead screw, linear actuators; and a keypad and a tiny board.
import { board, corners, type Cut, type LibraryPart, type PartTable, type XY } from './shape';

const WE = 'https://www.we-online.com/components/products/datasheet/';

const standoff = (long: number, item: string, deep?: number): LibraryPart => ({
  label: `Standoff M3, ${long} mm, thread at both ends (Würth ${item})`, group: 'Hardware', words: 'spacer stand-off hex pillar female steel pcb board mount distance bolt', sits: 'flat',
  solids: [{ from: 0, to: long, box: [6.351, 5.5], hex: true }],
  cuts: deep ? [{ from: -1, to: deep, round: 3, at: [0, 0] }, { from: long - deep, to: long + 1, round: 3, at: [0, 0] }] : [{ from: -1, to: long + 1, round: 3, at: [0, 0] }],
  screws: { size: 'M3', at: [[0, 0]], into: 'part' },
  note: `it stands on a face and a screw from below holds it; the board lies on its top, ${long} up, with a second screw${deep ? `; its threads are ${deep} deep` : ''}`,
  source: `${WE}${item}.pdf`,
});

/** Pololu's nylon spacers: the length of each and its number in their shop. */
const SPACERS = {
  'M2.5': { across: 4, inside: 2.7, all: [[4, 1971], [6, 1972], [8, 1973], [10, 1974], [12, 1975], [15, 1976], [20, 1977], [25, 1979]] },
  M3: { across: 5, inside: 3.3, all: [[4, 1981], [6, 1982], [8, 1983], [10, 1984], [12, 1985], [15, 1986], [20, 1987], [25, 1988]] },
} as const;
const spacers = (['M2.5', 'M3'] as const).flatMap((size) => SPACERS[size].all.map(([long, item]): [string, LibraryPart] => [`spacer-${size.toLowerCase()}x${long}`, {
  label: `Spacer for ${size}, ${long} mm, nylon (Pololu ${item})`, group: 'Hardware', words: 'distance tube sleeve bush plastic round pcb board mount', sits: 'flat',
  solids: [{ from: 0, to: long, round: SPACERS[size].across }], cuts: [{ from: -1, to: long + 1, round: SPACERS[size].inside, at: [0, 0] }],
  screws: { size, at: [[0, 0]] },
  note: `it has no thread: a screw goes right through it, ${long} longer than without it`, source: `https://www.pololu.com/product/${item}`,
}]));

/** What the entries for magnets share: a disc that goes in a pocket. */
const magnet = (across: number, high: number, item = `S-${String(across).padStart(2, '0')}-${String(high).padStart(2, '0')}-N`): LibraryPart => ({
  label: `Magnet, round, ${across} x ${high} mm`, group: 'Hardware', words: 'neodymium disc magnet closure lid latch strong', sits: 'flat',
  solids: [{ from: 0, to: high, round: across }],
  note: `for a pocket ${across + 0.2} wide and ${(high + 0.2).toFixed(1)} deep, with a drop of glue; mind which way round the two of a pair go; keep small magnets away from children`,
  source: `https://www.supermagnete.de/eng/disc-magnets-neodymium/disc-magnet-${across}mm-${high}mm_${item}`,
});

/** Actuonix L12, lying on its side, pushed in: the hole at its foot is at (0, 0) and its rod goes out along +x. */
const actuator = (stroke: number): LibraryPart => {
  const end = 52 + stroke;
  const eyes: XY[] = [[0, 0], [end, 0]];
  return {
    label: `Linear actuator, ${stroke} mm stroke (Actuonix L12)`, group: 'Motion', words: 'electric cylinder push pull piston motor servo micro Firgelli', sits: 'flat',
    solids: [
      { from: 3.45, to: 11.45, round: 9 }, { from: 3.45, to: 11.45, box: [4.6, 9], at: [2.3, 0] },
      { from: 0, to: 14.9, box: [37, 18], at: [23, 1.5] },
      { from: 1.45, to: 13.45, box: [end - 5 - 41.4, 12], at: [(end - 5 + 41.4) / 2, 0] },
      { from: 4.45, to: 10.45, box: [5.1, 9], at: [end - 2.55, 0] }, { from: 4.45, to: 10.45, round: 9, at: [end, 0] },
    ],
    cuts: eyes.map((at): Cut => ({ from: -1, to: 16, round: 4.25, at })),
    screws: { size: 'M4', at: eyes },
    note: `drawn pushed in: the hole of its rod is at x = ${end} and goes to x = ${end + stroke}; it needs a pin through each hole, about which it can turn: hold only its foot tight if the other end swings; its wires leave next to its foot`,
    source: 'https://s3.amazonaws.com/actuonix/Actuonix+L12+Datasheet.pdf', guessed: 'how far each hole is from the housing next to it, read off the drawing, and how thick its foot is',
  };
};

/** Ganter GN 237 of type A, open flat: its face against the wall is at z = 0, and it turns about a line along y. */
const hinge = (side: number, apart: number, hole: number, high: number, leaf: number, pin: number, size: string): LibraryPart => ({
  label: `Hinge ${side} x ${side} mm, metal, for screws ${size} (Ganter GN 237)`, group: 'Hardware', words: 'butt hinge door lid flap cover box turn pivot zinc steel aluminium', sits: 'flat',
  solids: [{ from: 0, to: leaf, box: [side, side] }, { from: 2 * pin - high, to: high, box: [2 * (high - pin), side], lying: 'y' }],
  cuts: corners(apart / 2, apart / 2).flatMap((at): Cut[] => [{ from: -1, to: leaf + 1, round: hole, at }, { from: leaf - hole / 2, to: leaf + 0.01, round: hole, top: 2 * hole + 0.02, at }]),
  screws: { size, at: corners(apart / 2, apart / 2) },
  note: `drawn open flat and as one piece: its left half goes on one part and its right half on the other, with 0.5 or more between those; it turns about a line along y, ${pin} above the wall; from flat it folds 180 deg towards the side of its pin, and 90 deg towards the wall; its screws have countersunk heads`,
  source: 'https://mm.digikey.com/Volume0/opasdata/d220001/medias/docus/448/237.pdf', guessed: 'how wide its holes are at the top, about twice their width in its drawing',
});

export const HARDWARE: PartTable = {
  'standoff-m3x6': standoff(6, '970060321'),
  'standoff-m3x10': standoff(10, '970100321'),
  'standoff-m3x15': standoff(15, '970150321'),
  'standoff-m3x20': standoff(20, '970200321'),
  'standoff-m3x25': standoff(25, '970250321', 7),
  'standoff-m3x30': standoff(30, '970300321', 7),
  'standoff-m3x10-stud': {
    label: 'Standoff M3, 10 mm, with a stud of 6 mm (Würth 971100321)', group: 'Hardware', words: 'spacer stand-off hex pillar male female steel pcb board mount distance bolt', sits: 'flat',
    solids: [{ from: 0, to: 10, box: [6.351, 5.5], hex: true }, { from: 9.9, to: 16, round: 3 }],
    cuts: [{ from: -1, to: 6, round: 3, at: [0, 0] }], screws: { size: 'M3', at: [[0, 0]], into: 'part' },
    note: 'it stands on a face and a screw from below holds it; the board lies on it, 10 up, and a nut or the next standoff goes on its stud', source: `${WE}971100321.pdf`,
  },
  ...Object.fromEntries(spacers),
  'magnet-5x2': magnet(5, 2),
  'magnet-6x3': magnet(6, 3),
  'magnet-8x3': magnet(8, 3),
  'magnet-10x3': magnet(10, 3),
  'magnet-15x3': magnet(15, 3),
  'magnet-20x5': magnet(20, 5),
  'hinge-30x30': hinge(30, 18, 4.3, 7.5, 4, 4.3, 'M4'),
  'hinge-40x40': hinge(40, 25, 5.3, 9, 5, 5.5, 'M5'),
  'hinge-50x50': hinge(50, 30, 6.4, 11.5, 6, 6.5, 'M6'),
  'hinge-60x60': hinge(60, 36, 8.3, 15, 8, 8.5, 'M8'),
  'lead-screw-nut-t8': {
    label: 'Nut for a lead screw T8, brass, with a flange', group: 'Motion', words: 'TR8x8 trapezoidal leadscrew nut Tr8 3D printer Z axis acme', sits: 'into',
    solids: [{ from: 0, to: 3.5, round: 22 }, { from: -10, to: 0.1, round: 10.2 }],
    cuts: [{ from: -11, to: 5, round: 8, at: [0, 0] }, ...([[8, 0], [0, 8], [-8, 0], [0, -8]] as const).map((at) => ({ from: -1, to: 5, round: 3.5, at }))],
    screws: { size: 'M3', at: [[8, 0], [0, 8], [-8, 0], [0, -8]] }, openings: [{ round: 10.6 }],
    note: 'its screw of 8 goes along z and moves it 8 a turn (there are also ones of 2 a turn, of the same size); many have a rim of about 1.5 on the other side of the flange',
    source: 'https://www.hta3d.com/en/t8-8-brass-flange-nut-for-8-mm-trapezoidal-lead-screw',
  },
  ...Object.fromEntries([10, 30, 50, 100].map((s) => [`linear-actuator-l12-${s}mm`, actuator(s)])),
  'keypad-3x4': {
    label: 'Keypad 3 x 4, phone style (Adafruit 1824)', group: 'Controls', words: 'number pad numeric keys matrix keyboard code lock 12 buttons telephone', sits: 'flat',
    solids: [{ from: 0, to: 3.1, box: [51, 64], corner: 2 }, { from: 3, to: 8.5, box: [43, 57] }, ...[-19.5, -6.5, 6.5, 19.5].flatMap((y) => [-14, 0, 14].map((x) => ({ from: 8.4, to: 11, box: [8.5, 7.5] as const, at: [x, y] as const })))],
    cuts: ([[-23, -29.5], [23, -29.5], [23, 29.5], [-23, 29.5]] as const).map((at) => ({ from: -1, to: 3.05, round: 2.4, at })),
    screws: { size: 'M2', at: [[-23, -29.5], [23, -29.5], [23, 29.5], [-23, 29.5]] },
    note: 'at is on its back; a front panel comes 3.1 above that, with a window of 47 x 58 with round corners, so that its block and its keys look through; its connector is in the middle of its lower edge',
    source: 'https://cdn-shop.adafruit.com/datasheets/1824_dims.jpg', guessed: 'how wide its raised block is (its drawing shows up to 46), and how high the rows of keys sit in it',
  },
  'seeed-xiao': {
    label: 'Seeed Studio XIAO (RP2040, ESP32C3 and the others)', group: 'Boards', words: 'microcontroller micro controller tiny small ESP32 C3 S3 C6 nRF52840 SAMD21 wifi bluetooth USB-C', sits: 'on',
    ...(({ solids, ports }) => ({ solids, ports }))(board([21, 17.8], 1, 1.5, { size: 'M2', across: 2, at: [] }, [{ name: 'USB-C', edge: 'left', at: 0, wide: 9, high: 3.2, deep: 6, out: 1.5 }])),
    note: 'it has no holes for screws: hold it by its edges in a pocket, or by its pins, in two rows of seven; its maker gives two sizes, this one and 20 x 17.5 in a data sheet: measure yours before you make a tight pocket', source: 'https://wiki.seeedstudio.com/XIAO-RP2040/', guessed: 'how thick the board is, how big its socket is and how far it stands out',
  },
};
