// Things that slide along a round rod, and couplings from one shaft to another.
import type { LibraryPart, PartTable, XY } from './shape';

const LM = 'https://www.focusbearing.com/products/model/linear_motion_bearings_454998/linear_motion_bearings.html';
const CDN = 'https://cdn-shop.adafruit.com/datasheets/';

const sleeve = (name: string, inside: number, across: number, long: number): LibraryPart => ({
  label: `Linear bearing ${name}, for a rod of ${inside} mm`, group: 'Motion', words: `linear ball bearing slide bushing rod rail LM${name.endsWith('LUU') ? ' long' : ''} 3D printer`, sits: 'flat',
  solids: [{ from: 0, to: long, round: across }], cuts: [{ from: -1, to: long + 1, round: inside, at: [0, 0] }],
  bore: { across: inside, deep: long },
  note: `it stands on its end, its rod goes along z; clamp it in a hole of ${across} with a slit, and do not press hard; it has two grooves for rings, which are not drawn`, source: LM,
});

const slider = (name: string, long: number, apart: number): LibraryPart => {
  const at: XY[] = [[-12, -apart / 2], [12, -apart / 2], [12, apart / 2], [-12, apart / 2]];
  return {
    label: `Linear bearing block ${name}, for a rod of 8 mm`, group: 'Motion', words: 'pillow block slide carriage rail linear ball bearing housing CNC', sits: 'flat',
    solids: [{ from: 0, to: 18, box: [34, long] }, { from: 17.9, to: 22, box: [18, long] }],
    cuts: [{ from: 7, to: 15, box: [8, long + 2], lying: 'y', at: [0, 0] }, ...at.map((a) => ({ from: -1, to: 8, round: 4, at: a }))],
    screws: { size: 'M4', at, into: 'part' },
    note: 'at is on its face with the four threads, 8 deep, on which a table is screwed; its rod runs along y, 11 above that face',
    source: `${CDN}sc8uudim.jpg`, guessed: 'how wide its raised middle is',
  };
};

const coupler = (item: string, a: number, b: number, across: number): LibraryPart => ({
  label: `Shaft coupling, flexible, ${a} to ${b} mm (Adafruit ${item})`, group: 'Motion', words: 'coupler coupling joint stepper motor lead screw axle aluminium aluminum', sits: 'flat',
  solids: [{ from: 0, to: 25, round: across }], cuts: [{ from: -1, to: 12.5, round: a, at: [0, 0] }, { from: 12.4, to: 26, round: b, at: [0, 0] }],
  bore: { across: a, deep: 12.5 },
  note: `the shaft of ${a} goes in at z = 0 and the one of ${b} from the other end; set screws hold them: leave room for the key at its side`,
  source: `https://www.adafruit.com/product/${item}`, guessed: 'how deep each shaft goes in, taken as half its length',
});

const SLEEVES = [['LM6UU', 6, 12, 19], ['LM8UU', 8, 15, 24], ['LM10UU', 10, 19, 29], ['LM12UU', 12, 21, 30], ['LM16UU', 16, 28, 37], ['LM8LUU', 8, 15, 45], ['LM10LUU', 10, 19, 55], ['LM12LUU', 12, 21, 57]] as const;

export const LINEAR: PartTable = {
  ...Object.fromEntries(SLEEVES.map(([n, d, o, l]) => [`linear-bearing-${n.toLowerCase()}`, sleeve(n, d, o, l)])),
  'linear-block-sc8uu': slider('SC8UU', 30, 18),
  'linear-block-sc8luu': slider('SC8LUU', 58, 42),
  'rod-support-sk8': {
    label: 'Rod support SK8, for a rod of 8 mm', group: 'Motion', words: 'shaft support holder rail clamp linear CNC', sits: 'flat',
    solids: [{ from: 0, to: 6, box: [42, 14] }, { from: 5.9, to: 32.8, box: [18, 14] }],
    cuts: [{ from: 16, to: 24, box: [8, 16], lying: 'y', at: [0, 0] }, { from: 20, to: 34, box: [1, 16], at: [0, 0] }, ...[-16, 16].map((x) => ({ from: -1, to: 7, round: 5.5, at: [x, 0] as const }))],
    screws: { size: 'M5', at: [[-16, 0], [16, 0]] },
    note: 'its rod runs along y, 20 above its foot; a screw M4 through its top clamps the rod', source: `${CDN}1182dimensions.gif`, guessed: 'how wide its slit is',
  },
  'shaft-coupling-5-5': coupler('1175', 5, 5, 18),
  'shaft-coupling-5-8': coupler('1176', 5, 8, 18),
};
