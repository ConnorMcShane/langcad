// Sound: speakers, buzzers, a microphone, and the sockets for its cables. All sit behind their panel.
import type { LibraryPart, Lump, PartTable, XY } from './shape';

const VISATON = 'its basket is drawn as a full cylinder; in truth it gets narrower towards the magnet';
const square = (half: number): XY[] => [[-half, -half], [half, -half], [half, half], [-half, half]];
const NEUTRIK = 'https://www.neutrik.com/media/10096/download/02%20Neutrik%20PG%20EN%20-%20Section%20Plugs%20&%20Jacks%20-%20202110-V24.pdf?v=9';

/** A speaker against the back of its panel: `flange` in depth, `deep` in all, and the hole for its cone. */
const speaker = (p: { readonly label: string; readonly words?: string; readonly rim: Lump; readonly more?: readonly Lump[]; readonly basket: number; readonly deep: number; readonly hole: number; readonly screws?: readonly [string, number, readonly XY[]]; readonly note?: string; readonly source: string; readonly guessed: string }): LibraryPart => ({
  label: p.label, group: 'Sound', words: `loudspeaker driver audio ${p.words ?? ''}`, sits: 'behind',
  solids: [p.rim, ...(p.more ?? []), { from: -p.deep, to: p.rim.from + 0.1, round: p.basket }],
  ...(p.screws && { cuts: p.screws[2].map((at) => ({ from: p.rim.from - 1, to: 1, round: p.screws![1], at })), screws: { size: p.screws[0], at: p.screws[2] } }),
  openings: [{ round: p.hole }],
  note: `close the opening with a grille if you like: many small holes or slots${p.note ? `; ${p.note}` : ''}`,
  source: p.source, guessed: p.guessed,
});

const buzzer = (label: string, across: number, high: number, pins: number, long: number, source: string, guessed: string): LibraryPart => ({
  label, group: 'Sound', words: 'buzzer beeper piezo tone alarm', sits: 'behind',
  solids: [{ from: -high, to: 0, round: across }, ...[-1, 1].map((s) => ({ from: -high - long, to: -high + 0.1, round: 0.6, at: [(s * pins) / 2, 0] as const }))],
  openings: [{ round: 4 }],
  note: 'its sound comes out of the hole in the middle of its top; it is held by its board, or by a printed ring round it',
  source, guessed,
});

/** A 6.35 mm socket: its middle line is `up` above its underside. */
const jack = (p: { readonly label: string; readonly words: string; readonly size: XY; readonly mid: XY; readonly deep: number; readonly nose: number; readonly across: number; readonly hole: number; readonly tags: number; readonly panel: number; readonly note: string; readonly guessed: string }): LibraryPart => {
  const under = p.mid[1] - p.size[1] / 2;
  return {
    label: p.label, group: 'Connectors', words: `6.35 mm 1/4 inch quarter inch jack socket audio guitar instrument headphone ${p.words}`, sits: 'behind',
    solids: [
      { from: -p.deep, to: 0, box: p.size, at: p.mid },
      { from: -0.1, to: p.nose, round: p.across },
      ...[-1, 1].map((s) => ({ from: -p.deep + 3, to: -3, box: [0.8, p.tags + 0.1] as const, at: [p.mid[0] + s * (p.size[0] / 2 - 0.4), under - p.tags / 2 + 0.05] as const })),
    ],
    cuts: [{ from: -p.deep + 2, to: p.nose + 1, round: 6.4, at: [0, 0] }],
    openings: [{ round: p.hole }], panel: p.panel, note: p.note, source: NEUTRIK, guessed: p.guessed,
  };
};

const mini = (label: string, words: string, wide: number, source: string): LibraryPart => ({
  label, group: 'Connectors', words: `3.5 mm jack socket minijack audio headphone synth eurorack patch cable Thonkiconn ${words}`, sits: 'behind',
  solids: [{ from: -9, to: 0, box: [wide, 10.5], at: [0, 0.75] }, { from: -0.1, to: 5.5, round: 6 }, { from: -12.5, to: -8.9, box: [6, 6] }],
  cuts: [{ from: -8, to: 6, round: 3.6, at: [0, 0] }],
  openings: [{ round: 6.3 }], panel: 2.5,
  note: 'a nut on its thread holds it',
  source, guessed: 'the thickest panel, which leaves 2 for the nut, and where its pins are: they are drawn as one block',
});

export const SOUND: PartTable = {
  'speaker-visaton-frs7': speaker({
    label: 'Speaker 66 mm, full range (Visaton FRS 7 S)', words: '6.5 cm 2.5 inch', rim: { from: -3, to: 0, box: [66.5, 66.5], corner: 5 }, basket: 62, deep: 32, hole: 61, screws: ['M4', 4.5, square(26.73)],
    source: 'https://mouser.com/datasheet/2/700/FRS_7_S_2018-3460691.pdf', guessed: `${VISATON}; how round its corners are`,
  }),
  'speaker-visaton-frs8': speaker({
    label: 'Speaker 78 mm, full range (Visaton FRS 8)', words: '8 cm 3.3 inch 3 inch', rim: { from: -4.6, to: 0, box: [78, 78], corner: 12 }, basket: 71, deep: 40, hole: 73, screws: ['M4', 4.5, square(29.25)],
    source: 'https://static.chipdip.ru/lib/801/DOC035801015.pdf', guessed: `${VISATON}; how round its corners are, and its rim, drawn 4.6 thick all over`,
  }),
  'speaker-visaton-frs8m': speaker({
    label: 'Speaker 78 mm, full range, strong magnet (Visaton FRS 8 M)', words: '8 cm 3.3 inch 3 inch bass', rim: { from: -2.1, to: 0, box: [78, 78], corner: 12 }, basket: 75, deep: 47, hole: 75, screws: ['M4', 4.5, square(29.35)],
    source: 'https://mouser.com/datasheet/2/700/FRS_8_M_2001-3460435.pdf', guessed: `${VISATON}; how round its corners are, and which of its rims the 2.1 is`,
  }),
  'speaker-visaton-fr58': speaker({
    label: 'Speaker 58 mm, full range (Visaton FR 58)', words: '2 inch', rim: { from: -1.9, to: 0, box: [58.5, 58.5], corner: 5 }, basket: 52, deep: 28, hole: 57, screws: ['M4', 4, square(22.8)],
    source: 'https://mouser.com/datasheet/2/700/fr58_8-1284375.pdf', guessed: `${VISATON}; how round its corners are`,
  }),
  'speaker-visaton-frs5': speaker({
    label: 'Speaker 50 mm, full range, two lugs (Visaton FRS 5 XWP)', words: '5 cm 2 inch waterproof', rim: { from: -1.5, to: 0, round: 52.5 }, more: [{ from: -1.5, to: 0, box: [68, 9], corner: 4 }], basket: 50, deep: 35, hole: 46, screws: ['M4', 4.2, [[-30, 0], [30, 0]]],
    note: 'to put it in from the front instead, make the hole 50.5', source: 'https://mouser.com/datasheet/2/700/frs5xwp_8-1284529.pdf', guessed: `${VISATON}; how wide its two lugs are, and the opening, which its maker gives for its sister FRS 5`,
  }),
  'speaker-3-inch': speaker({
    label: 'Speaker 3 inch (Adafruit 1314)', words: '8 cm 78 mm', rim: { from: -2, to: 0, box: [78, 78], corner: 8 }, basket: 72, deep: 25, hole: 70, screws: ['M4', 4, square(29.7)],
    source: 'https://cdn-shop.adafruit.com/product-files/1314/C2463-001_datasheet.pdf', guessed: 'how thick its rim is, how round its corners are, how wide its basket is and the opening',
  }),
  'speaker-40mm-5w': speaker({
    label: 'Speaker 40 mm, 5 W (Adafruit 3968)', words: '4 cm small', rim: { from: -3, to: 0, round: 40 }, basket: 36.5, deep: 21, hole: 36,
    note: 'it has no screw holes: hold it with a printed ring, or glue its rim', source: 'https://cdn-shop.adafruit.com/product-files/3968/H-23071740-02.pdf', guessed: 'how thick its rim is and the opening; its basket is drawn as a full cylinder',
  }),
  'speaker-28mm': {
    label: 'Speaker 28 mm, thin, metal (Adafruit 1890)', group: 'Sound', words: 'loudspeaker mini small flat audio', sits: 'behind',
    solids: [{ from: -4.5, to: 0, round: 28 }], openings: [{ round: 24 }],
    note: 'it has no screw holes: hold it with a printed ring, or glue its rim', source: 'https://www.adafruit.com/product/1890', guessed: 'the opening',
  },
  'speaker-oval-30x20': {
    label: 'Speaker 30 x 20 mm, thin, oval (Adafruit 3923)', group: 'Sound', words: 'loudspeaker mini small flat audio', sits: 'behind',
    solids: [{ from: -5, to: 0, box: [30, 20], corner: 9 }], openings: [{ box: [24, 14] }],
    note: 'it has no screw holes: hold it with a printed frame, or glue its rim', source: 'https://www.adafruit.com/product/3923', guessed: 'how round its ends are, and the opening',
  },
  'buzzer-piezo-12mm': buzzer('Piezo buzzer 12 mm (TDK PS1240)', 12.2, 6.5, 5, 4, 'https://cdn-shop.adafruit.com/product-files/160/160_ds.pdf', 'how long its pins are drawn, and the hole for the sound'),
  'buzzer-5v-12mm': buzzer('Buzzer 5 V, 12 mm, beeps by itself (Adafruit 1536)', 12, 9.7, 7.6, 6, 'https://www.adafruit.com/product/1536', 'the hole for the sound'),
  'microphone-electret': {
    label: 'Electret microphone 9.7 mm (CUI CMA-4544PF-W)', group: 'Sound', words: 'mic capsule voice sound sensor', sits: 'behind',
    solids: [{ from: -4.5, to: 0, round: 9.7 }, ...[-1.25, 1.25].map((x) => ({ from: -9, to: -4.4, round: 0.5, at: [x, 0] as const }))],
    openings: [{ round: 2 }],
    note: 'hold it in a printed ring, tight against the panel', source: 'https://cdn-shop.adafruit.com/datasheets/CMA-4544PF-W.pdf', guessed: 'the hole for the sound',
  },
  'jack-3.5mm-mono': mini('Socket 3.5 mm, mono, upright (Thonkiconn PJ398SM)', 'PJ301', 9, 'https://www.thonk.co.uk/shop/thonkiconn/'),
  'jack-3.5mm-stereo': mini('Socket 3.5 mm, stereo, upright (Thonkiconn PJ366ST)', 'TRS', 10, 'https://www.thonk.co.uk/wp-content/uploads/2017/07/Stereo-Thonkiconn-Datasheetimage.jpg'),
  'jack-6.35mm-stereo': jack({
    label: 'Socket 6.35 mm, stereo, plastic nut (Neutrik NMJ6HFD2)', words: 'TRS', size: [18.2, 15.7], mid: [0, -0.29], deep: 24, nose: 8.85, across: 11, hole: 11.3, tags: 4, panel: 3,
    note: 'its nut is 17.5 across and 4.75 thick', guessed: 'where along its length its pins are',
  }),
  'jack-6.35mm-chrome': jack({
    label: 'Socket 6.35 mm, mono, chrome ferrule (Neutrik NMJ4HC-S)', words: 'TS', size: [18.2, 15.5], mid: [0, -0.17], deep: 23.53, nose: 3, across: 11.3, hole: 11.5, tags: 6.95, panel: 4.7,
    note: 'its ferrule is screwed in from the front, stands out 3.75 and is not drawn', guessed: 'where along its length its tags are',
  }),
  'jack-6.35mm-slim': jack({
    label: 'Socket 6.35 mm, slim, plastic nut (Neutrik NRJ4HF)', words: 'TS mono', size: [15.75, 12.7], mid: [1.445, -0.15], deep: 24.3, nose: 8.9, across: 11, hole: 11.3, tags: 4, panel: 3,
    note: 'its body reaches 6.4 to one side and 9.3 to the other: leave 9.5 on both', guessed: 'which side is the wider one, and its pins',
  }),
  'xlr-socket-5-pin': {
    label: 'XLR socket, 5 pins, with a sealing cap (Neutrik NC5FDXX-TOP)', group: 'Connectors', words: 'XLR DMX light stage audio D size chassis', sits: 'into',
    solids: [{ from: 0, to: 10.6, box: [27.7, 32.7], corner: 3 }, { from: -24.6, to: 0.1, round: 23.6 }],
    cuts: [{ from: -1, to: 12, round: 3.2, at: [-9.5, 12] }, { from: -1, to: 12, round: 3.2, at: [9.5, -12] }],
    screws: { size: 'M3', at: [[-9.5, 12], [9.5, -12]] }, openings: [{ round: 24 }],
    note: 'its cap hangs 46 below it on a strap and is not drawn; other sockets of the D size take the same hole and screws, with a smaller flange', source: 'https://mouser.com/datasheet/2/289/Neutrik_11_25_2024_NC5FDXX_TOP-3534855.pdf', guessed: 'its flange and the closed cap are drawn as one block',
  },
};
