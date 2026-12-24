// Push buttons, small slide switches, encoders with a nut, and knobs.
import type { LibraryPart, PartTable, XY } from './shape';

const ADA = 'https://www.adafruit.com/product/';
const ALPS = 'https://sy-dep-epc-lpc.web.cern.ch/components/datasheets/epc-lpc%20(converters)/SKHH%20-%20Push%20Button%20-%20ALPS.pdf';
const OMRON = 'https://cdn-shop.adafruit.com/datasheets/B3F-1000-Omron.pdf';

const legs = (x: number, y: number, size: XY): LibraryPart['solids'] => [[-x, -y], [x, -y], [x, y], [-x, y]].map(([a, b]) => ({ from: -7, to: -1.5, box: size, at: [a!, b!] as const }));

/** Alps SKHH: `high` is from its board to the top of its stem. Drawn with the top of its body, 3.5 above the board, against the panel. */
const tact = (high: number, stem: number): LibraryPart => ({
  label: `Tactile button 6 x 6 mm, ${high} mm high`, group: 'Controls', words: 'tact push button switch momentary small pcb Alps SKHH', sits: 'behind',
  solids: [{ from: -3.5, to: 0, box: [6, 6] }, { from: -0.1, to: high - 3.5, round: stem }, ...legs(3.25, 2.25, [0.7, 0.6])],
  openings: [{ round: stem + 0.6 }], ...(high >= 7 && { panel: Math.floor((high - 4.5) * 2) / 2 }),
  note: `it is held by its board, whose top is 3.5 behind the panel; its stem comes ${Number((high - 3.5).toFixed(1))} out of the body${high < 7 ? ', too little for a panel: print a key that pushes on it' : ''}`,
  source: ALPS, guessed: 'how thick its pins are',
});

const PEC11R = [[15, 5, 7], [20, 7, 10], [25, 7, 12], [30, 7, 12]] as const;
const encoder = ([long, thread, flat]: (typeof PEC11R)[number]): LibraryPart => ({
  label: `Rotary encoder with a nut and a push switch, ${long} mm shaft (Bourns PEC11R)`, group: 'Controls', words: 'encoder dial endless rotary button threaded', sits: 'behind',
  solids: [{ from: -6.5, to: 0, box: [12.5, 13.4] }, { from: -10, to: -6.4, box: [9, 11] }, { from: -0.1, to: thread, round: 7 }, { from: thread - 0.1, to: long, round: 6 }],
  cuts: [{ from: long - flat, to: long + 1, box: [8, 2], at: [0, 2.5] }],
  openings: [{ round: 7.4 }], panel: thread - 2.5,
  shaft: { across: 6, high: long, flat: 1.5 },
  note: 'a nut of 10 across on its M7 x 0.75 thread holds it, with a washer of 12; it turns without end',
  source: 'https://www.bourns.com/docs/Product-Datasheets/PEC11R.pdf', guessed: 'its pins are drawn as one block; the thickest panel, which leaves 2.5 for the nut and washer',
});

const knob = (p: { readonly label: string; readonly words?: string; readonly base: number; readonly top: number; readonly high: number; readonly hole: number; readonly deep: number; readonly flat?: number; readonly note: string; readonly source: string; readonly guessed?: string }): LibraryPart => ({
  label: p.label, group: 'Controls', words: `cap for a shaft potentiometer encoder 6 mm ${p.words ?? ''}`, sits: 'flat',
  solids: [{ from: 0, to: p.high, round: p.base, top: p.top }],
  cuts: [{ from: -1, to: p.deep, round: p.hole, at: [0, 0] }],
  bore: { across: p.hole, deep: p.deep, ...(p.flat && { flat: p.flat }) },
  note: p.note, source: p.source, ...(p.guessed && { guessed: p.guessed }),
});

export const BUTTONS: PartTable = {
  ...Object.fromEntries(([[4.3, 3.5], [5, 3.5], [7, 3.3], [9.5, 3], [13, 3], [17, 3]] as const).map(([h, d]) => [`tactile-button-6x6x${h}`, tact(h, d)])),
  'tactile-button-12x12': {
    label: 'Tactile button 12 x 12 mm, round plunger (Omron B3F-4000)', group: 'Controls', words: 'tact push button switch momentary pcb', sits: 'behind',
    solids: [{ from: -3.5, to: 0, box: [12, 12] }, { from: -0.1, to: 0.8, round: 7.1 }, ...legs(6.25, 2.5, [1, 1])], openings: [{ round: 7.6 }],
    note: 'it is held by its board, whose top is 3.5 behind the panel; its plunger is 0.8 high: print a key that pushes on it', source: OMRON, guessed: 'how thick its pins are',
  },
  'tactile-button-12x12-cap': {
    label: 'Tactile button 12 x 12 mm, square plunger for a cap (Omron B3F-4050)', group: 'Controls', words: 'tact push button switch momentary pcb keycap', sits: 'behind',
    solids: [{ from: -3.5, to: 0, box: [12, 12] }, { from: -0.1, to: 3.8, box: [3.8, 3.8] }, ...legs(6.25, 2.5, [1, 1])], openings: [{ box: [4.4, 4.4] }], panel: 2.5,
    note: 'it is held by its board, whose top is 3.5 behind the panel; a cap clicks on its plunger, and then the opening has to be as wide as the cap', source: OMRON, guessed: 'how thick its pins are',
  },
  'arcade-button-24mm': {
    label: 'Arcade button 24 mm, with a light (Adafruit 3429)', group: 'Controls', words: 'push game big button LED translucent mini', sits: 'into',
    solids: [{ from: 0, to: 3, round: 27.6 }, { from: 2.9, to: 7.2, round: 19.6 }, { from: -26, to: 0.1, round: 23.9 }, { from: -29, to: -25.9, box: [10, 6] }], openings: [{ round: 24.2 }], panel: 12.7,
    note: 'a nut of about 33 across behind the panel holds it; leave 35 behind the panel with its wires', source: `${ADA}3429`, guessed: 'where its tags are, and how its height is shared between rim and plunger',
  },
  'arcade-button-30mm': {
    label: 'Arcade button 30 mm, with a light (Adafruit 3491)', group: 'Controls', words: 'push game big button LED translucent', sits: 'into',
    solids: [{ from: 0, to: 4.7, round: 33.3 }, { from: 4.6, to: 9.55, round: 22.65 }, { from: -28.6, to: 0.1, round: 28 }, { from: -33.3, to: -28.5, box: [12, 6] }], openings: [{ round: 28.5 }], panel: 12.7,
    note: 'its thread is 28; it is sold for holes of 30, which its rim of 33.3 hides as well; a nut behind the panel holds it', source: 'https://cdn-shop.adafruit.com/product-files/3491/30mm+LED+button+diagram.jpeg', guessed: 'where its tags are; the thickest panel, taken from the guide of its shop on arcade buttons',
  },
  'arcade-button-60mm': {
    label: 'Arcade button 60 mm, dome, with a light (Adafruit 1192)', group: 'Controls', words: 'push game large big dome button LED quiz buzzer', sits: 'into',
    solids: [{ from: 0, to: 10, round: 60.8, top: 55.3 }, { from: 9.9, to: 15.2, round: 51.9, top: 40 }, { from: -30.5, to: 0.1, round: 23.9 }, { from: -52.4, to: -30.4, round: 20 }, ...[-18.85, 18.85].map((x) => ({ from: -3, to: 0.1, round: 3.3, at: [x, 0] as const }))],
    openings: [{ round: 24.2 }, { round: 3.8, at: [-18.85, 0] }, { round: 3.8, at: [18.85, 0] }], panel: 12.7,
    note: 'a nut behind the panel holds it, and two pins stop it from turning; its switch is put on from behind', source: `${ADA}1192`, guessed: 'how long its two pins are, how wide its switch is, the thickest panel, and the shape of its dome',
  },
  'push-button-16mm': {
    label: 'Push button 16 mm, plastic (Adafruit 1445)', group: 'Controls', words: 'momentary round panel switch', sits: 'into',
    solids: [{ from: 0, to: 2, round: 18 }, { from: 1.9, to: 6.5, round: 13 }, { from: -13, to: 0.1, round: 15.6 }, ...[-4.75, 4.75].map((x) => ({ from: -18.3, to: -12.9, box: [0.7, 3.2] as const, at: [x, 0] as const }))], openings: [{ round: 16 }], panel: 6,
    note: 'a nut holds it; its thread has two flat sides 15 apart, so a hole of 16 with such flats stops it from turning', source: 'https://cdn-shop.adafruit.com/datasheets/R13diagram.jpg', guessed: 'the thickest panel',
  },
  'metal-button-16mm': {
    label: 'Metal push button 16 mm, with a light ring (Adafruit 481)', group: 'Controls', words: 'rugged vandal momentary round panel switch LED power', sits: 'into',
    solids: [{ from: 0, to: 1.5, round: 18 }, { from: -29.7, to: 0.1, round: 15.9 }, { from: -35.3, to: -29.6, box: [8, 8] }], openings: [{ round: 16.2 }], panel: 13,
    note: 'a nut of 19 across, 22 over its corners, holds it from behind', source: 'https://cdn-shop.adafruit.com/datasheets/metal16mmbuttons.jpg', guessed: 'its tags are drawn as one block',
  },
  'metal-button-16mm-rgb': {
    label: 'Metal push button 16 mm, short, with an RGB light ring (Adafruit 3350)', group: 'Controls', words: 'rugged vandal momentary round panel switch LED colour color power', sits: 'into',
    solids: [{ from: 0, to: 1.5, round: 18.5 }, { from: -20, to: 0.1, round: 15.9 }], openings: [{ round: 16.2 }], panel: 6,
    note: 'a nut of 19 across, 22 over its corners, holds it from behind; leave 10 more for its wires', source: 'https://cdn-shop.adafruit.com/product-files/3350/Datasheet+.pdf',
  },
  'slide-switch-ss12': {
    label: 'Slide switch, small, 3 pins (SS-12E17)', group: 'Controls', words: 'on off power switch SPDT breadboard pcb SS12D00', sits: 'behind',
    solids: [{ from: -6, to: 0, box: [11.6, 4.1] }, { from: -0.1, to: 2, box: [2, 2] }, ...[-2.5, 0, 2.5].map((x) => ({ from: -10, to: -5.9, box: [0.6, 0.5] as const, at: [x, 0] as const }))], openings: [{ box: [5, 2.4] }], panel: 1.2,
    note: 'its lever is drawn in the middle and moves 1.25 each way along x; it is held by its board, or by a printed frame', source: 'https://cdn-shop.adafruit.com/product-files/805/SS-12E17G2-revised.pdf', guessed: 'how long its pins are',
  },
  ...Object.fromEntries(PEC11R.map((e) => [`rotary-encoder-pec11r-${e[0]}mm`, encoder(e)])),
  'knob-16mm': knob({ label: 'Knob 16 mm for a 6 mm shaft with a flat (Eagle 450-BA)', words: 'D shaft push on', base: 16, top: 11.1, high: 14.5, hole: 6, deep: 12, flat: 4.5, note: 'it is pushed on; its hole is drawn round, without its flat', source: 'https://cdn-shop.adafruit.com/datasheets/EPD-200732.pdf' }),
  'knob-soft-t18': knob({ label: 'Knob, soft touch, for a ribbed 6 mm shaft T18 (Adafruit 2048)', words: 'knurled splined rubber push on', base: 16, top: 11, high: 15, hole: 6, deep: 12, note: 'it is pushed on; its hole is drawn smooth', source: 'https://cdn-shop.adafruit.com/product-files/2048/Datasheet.jpg', guessed: 'how deep its hole is' }),
  'knob-micro-13mm': knob({ label: 'Knob 13 mm, slim, for a ribbed 6 mm shaft (Adafruit 5541)', words: 'knurled splined push on small', base: 12.7, top: 11.92, high: 15.78, hole: 6.3, deep: 14.3, note: 'it is pushed on; its hole is drawn smooth', source: 'https://cdn-shop.adafruit.com/product-files/5541/knob+drawing.jpg' }),
  'knob-metal-20mm': {
    label: 'Knob 20 mm, metal, with a set screw (Adafruit 5527)', group: 'Controls', words: 'cap for a shaft potentiometer encoder 6 mm aluminium aluminum machined knurled', sits: 'flat',
    solids: [{ from: 0, to: 3.1, round: 18 }, { from: 3, to: 15.5, round: 20 }],
    cuts: [{ from: -1, to: 3, round: 15, at: [0, 0] }, { from: 2.9, to: 12, round: 6, at: [0, 0] }],
    bore: { across: 6, deep: 12 },
    note: 'its hole for the shaft begins 3 above its underside, so that a nut has room under it; an M4 set screw holds it, 6.4 up', source: 'https://cdn-shop.adafruit.com/product-files/5527/Datasheet.pdf',
  },
};
