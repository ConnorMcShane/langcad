// Things to turn, push and slide.
import type { LibraryPart, PartTable } from './shape';

/** Bourns PTA, single: its length, the distance of its screws and that of its end pins, by travel. */
const FADERS = [[15, 30, 26, 28.5], [20, 35, 31, 33], [30, 45, 41, 43.5], [45, 60, 56, 58.5], [60, 75, 71, 73.5]] as const;

function fader([travel, long, screws, pins]: (typeof FADERS)[number]): LibraryPart {
  return {
    label: `Slide potentiometer (fader), ${travel} mm travel`,
    group: 'Controls',
    words: 'fader slider slide pot sliding mixer volume dimmer Bourns PTA',
    sits: 'behind',
    solids: [{ from: -6.5, to: 0, box: [long, 9] }, { from: -0.1, to: 15, box: [4, 1.2] }, { from: -10, to: -6.4, box: [0.5, 5], at: [-pins / 2, 0] }, { from: -10, to: -6.4, box: [0.5, 5], at: [pins / 2, 0] }],
    cuts: [-1, 1].map((s) => ({ from: -3, to: 1, round: 2, at: [(s * screws) / 2, 0] })),
    screws: { size: 'M2', at: [[-screws / 2, 0], [screws / 2, 0]], into: 'part' },
    openings: [{ box: [travel + 7, 3] }],
    panel: 5,
    note: `the lever is drawn in the middle and slides ${travel / 2} each way along x; its end is 4 x 1.2, for a cap`,
    source: 'https://www.bourns.com/docs/Product-Datasheets/PTA.pdf',
    guessed: 'how deep the threads of the screws go',
  };
}

export const CONTROLS: PartTable = {
  'potentiometer-16mm': {
    label: 'Potentiometer, 16 mm, 6 mm shaft',
    group: 'Controls',
    words: 'pot knob dial volume rotary control Alpha RV16',
    sits: 'behind',
    solids: [{ from: -9.1, to: 0, round: 17 }, { from: -3.8, to: -1, box: [12.5, 13.5], at: [0, -6.75] }, { from: -0.1, to: 6.5, round: 7 }, { from: -0.1, to: 2, box: [1.2, 2.8], at: [-7.8, 0] }, { from: 6.4, to: 15, round: 6 }],
    cuts: [{ from: 8, to: 16, box: [8, 2], at: [0, 2.5] }],
    openings: [{ round: 7.5 }, { round: 3.2, at: [-7.8, 0] }],
    panel: 4,
    shaft: { across: 6, high: 15, flat: 1.5 },
    note: 'a nut on its M7 x 0.75 thread holds it; the small hole stops it from turning, and a knob of 20 or wider hides that hole; it turns 300 deg. Drawn with the flat shaft, 15 long; others are ribbed',
    source: 'https://static.rapidonline.com/pdf/571098_v1.pdf',
    guessed: 'how wide the row of its three tags is',
  },
  'rotary-encoder-ec11': {
    label: 'Rotary encoder EC11, with a push switch',
    group: 'Controls',
    words: 'encoder knob dial endless rotary button Alps',
    sits: 'behind',
    solids: [{ from: -4.5, to: 0, box: [11.7, 12] }, { from: -8, to: -4.4, box: [9.2, 12] }, { from: -0.1, to: 7, round: 7 }, { from: 6.9, to: 20, round: 6 }],
    cuts: [{ from: 10, to: 21, box: [8, 2], at: [0, 2.5] }],
    openings: [{ round: 7.5 }],
    panel: 5,
    shaft: { across: 6, high: 20, flat: 1.5 },
    note: 'it turns without end and is pushed in 1.5; leave that much under the knob. This one is held by its board; some makes have an M7 thread and a nut',
    source: 'https://www.mikrocontroller.net/attachment/59589/ALPS-Drehencoder.pdf',
    guessed: 'its pins are drawn as one block',
  },
  ...Object.fromEntries(FADERS.map((f) => [`fader-${f[0]}mm`, fader(f)])),
  'key-switch-mx': {
    label: 'Key switch, Cherry MX size',
    group: 'Controls',
    words: 'button push mechanical keyboard key Cherry MX2A Kailh Gateron pad tactile',
    sits: 'into',
    // Its cover gets narrower upwards, which a key cap needs: it comes down over it.
    solids: [
      { from: -5, to: 0.1, box: [13.9, 13.9] }, { from: 0, to: 1, box: [15.6, 15.6], corner: 1 },
      { from: 0.9, to: 2.5, box: [14.6, 14.2] }, { from: 2.4, to: 3.3, box: [14, 13.5] }, { from: 3.2, to: 4.2, box: [13.6, 12.8] }, { from: 4.1, to: 5.2, box: [13, 12] }, { from: 5.1, to: 6.2, box: [11.6, 11.2] },
      { from: 6.1, to: 6.6, box: [5.6, 7.2] }, { from: 6.5, to: 10.2, box: [4, 1.1] }, { from: 6.5, to: 10.2, box: [1.3, 4] },
      { from: -8.3, to: -4.9, round: 4 },
    ],
    openings: [{ box: [14, 14] }],
    note: 'it clips into a plate of 1.5: make a thicker panel 1.5 thin round the hole. Keys are 19.05 apart. The key goes down 4. Its stem is a cross, 3.6 high from 6.6 above the plate: a bar of 4 x 1.1 along x and one of 1.3 x 4 along y. A printed cap needs slits of 4.2 x 1.3 along x and 1.5 x 4.2 along y, 3.8 deep, in a post at most 5.6 wide along x and 7.2 along y, which goes down into the switch; keep the rest of the cap 16.4 wide inside at its rim. A bought cap is part("keycap-1u")',
    source: 'https://media.onlinecomponents.com/productfiles/mf-che/cherry%20mx%20series%20key%20switch.pdf',
    guessed: 'the bars of its cross, which are those of a Kailh switch of the same size (https://cdn.shopify.com/s/files/1/3099/8088/files/Cream_Specs.pdf) and agree with a photo by Cherry; how its cover gets narrower, in steps measured off those drawings; the play of 0.1 on each side of a printed slit; the 19.05',
  },
};
