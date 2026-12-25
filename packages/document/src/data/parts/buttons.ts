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

/** Davies 1900 series, in fractions of an inch: across the skirt, high, across the upper part, how deep the hole goes. */
const skirted = (code: string, mm: number, across: number, high: number, upper: number, deep: number): LibraryPart => ({
  label: `Knob with a skirt, ${mm} mm (Davies ${code})`, group: 'Controls', words: 'fluted black pointer synth amplifier guitar pedal Moog MXR cap for a shaft potentiometer 6.35 mm 1/4 inch set screw', sits: 'flat',
  solids: [{ from: 0, to: 2, round: across }, { from: 1.9, to: high, round: upper }],
  cuts: [{ from: -1, to: deep, round: 6.4, at: [0, 0] }],
  bore: { across: 6.4, deep },
  note: 'its hole is for a shaft of 6.35 (1/4 inch); choose the kind with a brass bush and a set screw, which also holds on a plain shaft of 6; leave 0.5 to 1 between it and the panel',
  source: 'https://assets.rs-online.com/v1698802071/Datasheets/9da9b5c6df29c5f45b94ab6c91d9821b.pdf', guessed: 'how thick its skirt is; that the upper part is as wide as the C of the table, and its hole as deep as the D: the drawing covers several shapes with the same letters',
});

/** Alps RK09K113: `long` is from its board to the end of its shaft. Drawn with the top of its body, 7.6 above the board, against the panel. */
const small = (long: number, flat: number, panel: number, ribbed: boolean): LibraryPart => ({
  label: `Potentiometer 9 mm for a board, ${long} mm ${ribbed ? 'ribbed' : 'D'} shaft (Alps RK09K)`, group: 'Controls', words: `pot knob dial volume rotary control small vertical synth eurorack pcb ${ribbed ? 'knurled splined T18' : 'flat'}`, sits: 'behind',
  solids: [{ from: -7.6, to: 0, box: [9.8, 11.8], at: [0, -0.4] }, { from: -0.1, to: long - 7.6, round: 6 }, ...[-4.4, 4.4].map((x) => ({ from: -11.4, to: -7.5, box: [1, 2] as const, at: [x, 0] as const })), ...[-2.5, 0, 2.5].map((x) => ({ from: -10.8, to: -7.5, round: 0.8, at: [x, -6] as const }))],
  ...(!ribbed && { cuts: [{ from: long - 7.6 - flat, to: long, box: [8, 3] as const, at: [0, 3] as const }] }),
  openings: [{ round: 7 }], panel,
  note: `it has no nut: its board holds it, with the top of that board 7.6 behind the panel; its shaft of 6 comes ${Number((long - 7.6).toFixed(1))} out of its body${ribbed ? '; its ribs are drawn smooth' : ', with a flat over the last ' + flat}`,
  source: 'https://www.mikrocontroller.net/attachment/74244/B400_ALPS-RK09K.pdf', guessed: 'how far its body reaches below its shaft, measured off the drawing; how thick its pins are, and that its pins are drawn 1 nearer to the shaft than the 7 of its board; the thickest panel, which leaves room for a knob',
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
  'knob-skirt-19mm': skirted('1910', 19, 19, 12.7, 13.5, 10.3),
  'knob-skirt-29mm': skirted('1913', 29, 28.6, 15.9, 20.6, 12.7),
  'knob-skirt-32mm': skirted('1920', 32, 31.8, 19, 24.6, 15.1),
  'knob-skirt-38mm': skirted('1930', 38, 38, 22.2, 25.8, 19),
  'knob-skirt-52mm': skirted('1940', 52, 51.6, 23.8, 35, 20.6),
  ...Object.fromEntries(([[15, 6, 2], [20, 7, 5], [25, 12, 8], [30, 12, 12]] as const).map(([l, f, p]) => [`potentiometer-9mm-${l}mm`, small(l, f, p, false)])),
  ...Object.fromEntries(([[15, 6, 2], [20, 7, 5], [30, 7, 12]] as const).map(([l, f, p]) => [`potentiometer-9mm-${l}mm-ribbed`, small(l, f, p, true)])),
  'key-switch-choc': {
    label: 'Key switch, low, Kailh Choc PG1350', group: 'Controls', words: 'button push mechanical keyboard key keycap low profile thin pad macro', sits: 'into',
    solids: [{ from: -2.2, to: 0.1, box: [13.8, 13.8] }, { from: 0, to: 0.8, box: [15, 15], corner: 1 }, { from: 0.7, to: 2.8, box: [13.8, 13.8], corner: 1 }, { from: 2.7, to: 5.8, box: [4.9, 10.3] }, { from: -5.2, to: -2.1, round: 3.2 }, ...[-5.5, 5.5].map((y) => ({ from: -4.8, to: -2.1, round: 1.8, at: [0, y] as const }))],
    cuts: [-2.85, 2.85].map((y) => ({ from: 2.8, to: 6, box: [3, 1.2] as const, at: [0, y] as const })),
    openings: [{ box: [14, 14] }],
    note: 'its clips are for a plate of 1.3: make a thicker panel that thin round the hole; its underside and its board come 2.2 below the top of the plate; the key goes down 3; its key caps are not those of Cherry MX: they have two flat pegs that go into the two slits of its stem, 3 x 1.2 and 5.7 apart along y',
    source: 'https://p.globalsources.com/IMAGES/PDT/SPEC/629/K1236190629.pdf', guessed: 'its hole, 0.2 wider than its body, and how wide its stem is, measured off the drawing; how deep the slits in its stem are; its two thin pins are not drawn',
  },
  'keycap-1u': {
    label: 'Key cap for one key, Cherry MX fit, 18 x 18 mm', group: 'Controls', words: 'keycap 1u mechanical keyboard button top cross stem', sits: 'flat',
    solids: [{ from: 0, to: 2, box: [18.2, 18.2], corner: 0.5 }, { from: 1.9, to: 3.5, box: [17.6, 17.6], corner: 1 }, { from: 3.4, to: 5, box: [16.6, 16.6], corner: 1.5 }, { from: 4.9, to: 6.5, box: [15, 15], corner: 2 }, { from: 6.4, to: 7.9, box: [13.2, 13.2], corner: 2.5 }],
    cuts: [
      { from: -1, to: 1, box: [16.4, 16.4], at: [0, 0] }, { from: 0.9, to: 2, box: [15, 15], at: [0, 0] },
      // The room round its post: four blocks for each step.
      ...([[1.9, 3.2, 14], [3.1, 4.4, 13], [4.3, 5.65, 12.2]] as const).flatMap(([from, to, wide]) => [-1, 1].flatMap((k) => [
        { from, to, box: [(wide - 5.6) / 2, wide] as const, at: [(k * (wide + 5.6)) / 4, 0] as const },
        { from, to, box: [wide, (wide - 5.6) / 2] as const, at: [0, (k * (wide + 5.6)) / 4] as const },
      ])),
      { from: 1.9, to: 5.65, box: [4.1, 1.18], at: [0, 0] }, { from: 1.9, to: 5.65, box: [1.18, 4.1], at: [0, 0] },
    ],
    note: 'at is on its rim; on part("key-switch-mx") that rim is 4.6 above the top of the plate, and it goes down 4; it is pressed on a cross; keys are 19.05 apart, which leaves 0.9 between two caps; other caps are up to 4 higher, or slope',
    source: 'https://deskthority.net/wiki/images/c/c8/Cherry_MX_1%C3%971_keycap_specification_%281983%29.pdf', guessed: 'its round sides, drawn in steps; its top is drawn flat, without its hollow of 0.9, and its round post of 5.6 square',
  },
  'keypad-4x4-membrane': {
    label: 'Keypad 4 x 4, thin and self-adhesive (Parallax 27899)', group: 'Controls', words: 'number pad numeric keys matrix membrane keyboard code lock 16 buttons sticker', sits: 'flat',
    solids: [{ from: 0, to: 1, box: [69, 76], corner: 3 }],
    note: 'it is stuck on the front of a panel; its flat cable, 20 wide and 88 long, leaves at the middle of its lower edge: give it a slot of 23 x 3 there, so that the plug passes too; others of this kind are up to 1 larger',
    source: 'https://www.ece.nus.edu.sg/ee3032/html/Common/4x4MembraneKeypad.pdf', guessed: 'how thick it is, how round its corners are, and the slot',
  },
  'keypad-3x4-membrane': {
    label: 'Keypad 3 x 4, thin and self-adhesive (Adafruit 419)', group: 'Controls', words: 'number pad numeric keys matrix membrane keyboard code lock 12 buttons sticker', sits: 'flat',
    solids: [{ from: 0, to: 1, box: [70, 77], corner: 3 }],
    note: 'it is stuck on the front of a panel; its flat cable, 85 long with its plug, leaves at the middle of its lower edge: give it a slot of 22 x 3 there, so that the plug passes too',
    source: `${ADA}419`, guessed: 'how round its corners are, and the slot, from the 7 contacts of its plug, 2.54 apart',
  },
  'keypad-1x4-membrane': {
    label: 'Keypad 1 x 4, thin and self-adhesive (Adafruit 1332)', group: 'Controls', words: 'number pad keys membrane keyboard 4 buttons row sticker', sits: 'flat',
    solids: [{ from: 0, to: 1, box: [69.2, 20], corner: 3 }],
    note: 'it is stuck on the front of a panel; its flat cable, 87 long with its plug of 14.3 wide, goes through a slot of 16 x 3 in the panel: see on yours which edge it leaves from',
    source: `${ADA}1332`, guessed: 'how thick it is, taken as its sister of 3 x 4, how round its corners are, and the slot',
  },
  'knob-metal-20mm': {
    label: 'Knob 20 mm, metal, with a set screw (Adafruit 5527)', group: 'Controls', words: 'cap for a shaft potentiometer encoder 6 mm aluminium aluminum machined knurled', sits: 'flat',
    solids: [{ from: 0, to: 3.1, round: 18 }, { from: 3, to: 15.5, round: 20 }],
    cuts: [{ from: -1, to: 3, round: 15, at: [0, 0] }, { from: 2.9, to: 12, round: 6, at: [0, 0] }],
    bore: { across: 6, deep: 12 },
    note: 'its hole for the shaft begins 3 above its underside, so that a nut has room under it; an M4 set screw holds it, 6.4 up', source: 'https://cdn-shop.adafruit.com/product-files/5527/Datasheet.pdf',
  },
};
