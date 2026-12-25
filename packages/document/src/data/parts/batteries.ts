// Batteries and their holders, and a socket for a power plug. The holders by Pololu have no screw holes that are documented: they lie in a pocket of their size, or are held with tape.
import type { Cut, LibraryPart, Lump, Opening, PartTable, XY } from './shape';

const holder = (item: string, label: string, words: string, size: XY, high: number): LibraryPart => ({
  label: `${label} (Pololu ${item})`, group: 'Power', words: `battery holder box case batteries cells ${words}`, sits: 'flat',
  solids: [{ from: 0, to: high, box: size, corner: 1 }],
  note: 'it has two wires of 150; batteries may stand a little out of it; make a pocket for it with 0.5 of room on each side, or tape it down; other makers differ by a few mm',
  source: `https://www.pololu.com/product/${item}`,
  guessed: 'its shape is drawn as a plain block, and its maker gives no screw holes',
});

/** A round cell that lies along x. */
const cell = (label: string, words: string, across: number, long: number, source: string, note = ''): LibraryPart => ({
  label, group: 'Power', words: `battery cell ${words}`, sits: 'flat',
  solids: [{ from: 0, to: across, box: [long, across], lying: 'x' }],
  note: `it lies along x and is drawn as large as it may be, with its knob${note}`, source,
});

const coin = (name: string, across: number, high: number): LibraryPart => ({
  label: `Coin cell ${name}, ${across} x ${high} mm`, group: 'Power', words: 'button battery lithium 3V watch', sits: 'flat', solids: [{ from: 0, to: high, round: across }],
  note: 'drawn as large as it may be, on its + side; a child who swallows one is in danger: close its lid with a screw', source: `https://energy.panasonic.com/dam/master/pdf/en/datasheet/lithium/${name}_Datasheet_EN.pdf`,
});

const pouch = (item: string, power: number, size: XY, high: number): LibraryPart => ({
  label: `LiPo battery 3.7 V, ${power} mAh (Adafruit ${item})`, group: 'Power', words: 'battery lipo lithium polymer rechargeable flat pouch cell JST', sits: 'flat',
  solids: [{ from: 0, to: high, box: size }],
  note: 'its wires leave at one short side, with a plug; it swells a little with age: leave 1 above it and 1 round it, nothing sharp near it, and never press or screw on it',
  source: `https://www.adafruit.com/product/${item}`,
});

/** Keystone holders for 18650 cells, with pegs and pins below: the middles of its cells, half the distance of its pegs. */
const holder18650 = (item: string, cells: readonly number[], wide: number, peg: number): LibraryPart => {
  const pegs: XY[] = [[-27.6, -peg], [27.6, peg]];
  const pins: XY[] = cells.flatMap((y): XY[] => [[-35.8, y], [35.8, y]]);
  const two = cells.length > 1;
  const screws: XY[] = [[-27.6, 0], [27.6, 0]];
  return {
    label: `Battery holder for ${two ? 'two cells' : 'one cell'} 18650 (Keystone ${item})`, group: 'Power', words: 'battery holder lithium li-ion 18650 box case', sits: 'flat',
    solids: [
      { from: 0, to: 15, box: [77.1, wide] },
      ...pegs.map((at): Lump => ({ from: -3.3, to: 0.1, round: 3.5, at })), ...pins.map((at): Lump => ({ from: -3.6, to: 0.1, round: 1, at })), { from: -1.6, to: 0.1, round: 1.57, at: [35.8, -peg] },
    ],
    cuts: [...cells.map((y): Cut => ({ from: 0.6, to: 19, box: [68.9, 18.4], lying: 'x', at: [0, y] })), ...(two ? screws.map((at): Cut => ({ from: -1, to: 16, round: 3.2, at })) : [])],
    ...(two && { screws: { size: 'M3', at: screws } }),
    openings: [...pegs.map((at): Opening => ({ round: 4, at })), ...pins.map((at): Opening => ({ round: 2, at })), { round: 2.4, at: [35.8, -peg] }],
    note: `a cell in it reaches 18 above the face; its pegs click in, and its solder pins go through the holes, so leave room behind the face${two ? '' : '; it has no screws'}`,
    source: 'https://www.keyelco.com/userAssets/file/M65p27.pdf', guessed: 'how high its ends are, and its inside, which is drawn as a round trough',
  };
};

export const BATTERIES: PartTable = {
  'battery-holder-2xaa': holder('1150', 'Battery holder for 2 AA', 'penlite 3V', [59, 32], 15),
  'battery-holder-4xaa': holder('1153', 'Battery holder for 4 AA, in one layer', 'penlite 6V', [63, 58], 16),
  'battery-holder-4xaa-long': holder('1770', 'Battery holder for 4 AA, two and two in line', 'penlite 6V', [106, 32], 15),
  'battery-holder-2xaa-switch': holder('1160', 'Battery box for 2 AA, closed, with a switch', 'penlite 3V enclosed on off', [69, 34], 19),
  'battery-holder-2xaaa': holder('1141', 'Battery holder for 2 AAA', '3V', [53, 24], 13),
  'battery-holder-4xaaa': holder('1145', 'Battery holder for 4 AAA', '6V', [53, 50], 13),
  'battery-aa': cell('Battery AA', 'penlite LR6 mignon 1.5V', 14.5, 50.5, 'https://data.energizer.com/pdfs/E91NA0426.pdf'),
  'battery-aaa': cell('Battery AAA', 'LR03 micro 1.5V', 10.5, 44.5, 'https://energizer.com/wp-content/uploads/2025/01/ENR-max-aaa.pdf'),
  'battery-d': cell('Battery D', 'LR20 mono 1.5V large torch', 34.2, 61.5, 'https://www.tme.eu/Document/239eb261811a67c0592be523880bc0b7/bat-lr20-egb.pdf'),
  'coin-cell-cr2016': coin('CR2016', 20, 1.6),
  'coin-cell-cr2025': coin('CR2025', 20, 2.5),
  'coin-cell-cr2032': coin('CR2032', 20, 3.2),
  'coin-cell-cr2450': coin('CR2450', 24.5, 5),
  'battery-18650': cell('Battery 18650 with a protection board (Adafruit 1781)', 'lithium li-ion rechargeable 3.7V', 18, 69, 'https://www.adafruit.com/product/1781', '; cells without that board are about 65 long'),
  'battery-9v': {
    label: 'Battery 9 V', group: 'Power', words: 'battery block PP3 6LR61', sits: 'flat',
    solids: [{ from: 0, to: 17.5, box: [46.4, 26.5], corner: 2 }, ...[-6.35, 6.35].map((y) => ({ from: 5.75, to: 11.75, box: [2.2, 6] as const, at: [24.2, y] as const }))],
    note: 'it lies on its wide side with its two snaps at +x; its clip and wires take 10 more there', source: 'https://data.energizer.com/pdfs/522.pdf', guessed: 'how wide its snaps are and how round its corners',
  },
  'lipo-500mah': pouch('1578', 500, [36, 29], 4.75),
  'lipo-1200mah': pouch('258', 1200, [62, 34], 5),
  'lipo-2500mah': pouch('328', 2500, [60, 50], 7.3),
  'battery-holder-18650': holder18650('1043', [0], 20.7, 8),
  'battery-holder-2x18650': holder18650('1049', [-9.55, 9.55], 39.8, 17.5),
  'dc-jack-panel': {
    label: 'DC power socket 5.5 x 2.1 mm for a panel (Adafruit 610)', group: 'Connectors', words: 'barrel jack power plug adapter supply input 12V 5V DC-022', sits: 'into',
    solids: [{ from: 0, to: 2, round: 14 }, { from: -11.5, to: 0.1, round: 13 }, { from: -16, to: -11.4, box: [7, 7] }],
    cuts: [{ from: -8, to: 3, round: 6.3, at: [0, 2] }], openings: [{ round: 13.2 }], panel: 8,
    note: 'a nut on its M13 thread holds it from behind; the hole for the plug is 2 out of the middle; leave 25 behind the panel with its wires', source: 'https://cdn-shop.adafruit.com/product-files/610/P610_C690-001+MFG+PNKaweei+DC-022.pdf.pdf', guessed: 'how deep the hole for the plug is; its tags are drawn as one block',
  },
};
