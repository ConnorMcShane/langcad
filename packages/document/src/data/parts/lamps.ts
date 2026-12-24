// The end of a ready-made lamp cord set, for making shades. Only the outside, for fit: people buy the certified set as a whole.
import type { LibraryPart, PartTable } from './shape';

const ARDITI = 'https://www.spotled.be/telechargement/Arditi/2013/Technical_2013_ENG_061-110_E27-E26-E40.pdf';
const SAFE = 'buy it as a certified set with cable, switch and plug on it, use a LED bulb, and keep printed parts away from the warm bulb';

const ring = (across: number, high: number, code: string): LibraryPart => ({
  label: `Shade ring E27, ${across} mm (Arditi ${code})`, group: 'Lights', words: 'lampshade nut collar', sits: 'flat',
  solids: [{ from: 0, to: 2, round: across }, { from: 1.9, to: high, round: 43 }],
  cuts: [{ from: -1, to: high + 1, round: 40, at: [0, 0] }],
  note: 'it screws on the thread of 40 x 2.5 of the holder and presses the shade against its collar; drawn with its wide side at the shade',
  source: ARDITI, guessed: 'how thick its wide side is',
});

export const LAMPS: PartTable = {
  'lamp-holder-e27': {
    label: 'Pendant lamp holder E27 of a cord set, with a thread for a shade ring (size of Arditi A802)', group: 'Lights', words: 'lamp socket bulb pendant lampshade shade cord set cable set ready-made hanging light fitting', sits: 'behind',
    solids: [
      { from: -30, to: -13.4, round: 20, top: 37.5 },
      { from: -13.5, to: -1.9, round: 38.3 },
      { from: -2, to: 0, round: 46.1 },
      { from: -0.1, to: 24, round: 40 },
    ],
    cuts: [{ from: -5, to: 25, round: 34, at: [0, 0] }],
    openings: [{ round: 41 }], panel: 12,
    note: `the shade is the panel: the cable leaves behind it, the bulb is in front, and a shade ring holds it; ${SAFE}. Sets differ: some have a holder without a thread, others need a hole of 42 to 45, so measure yours`,
    source: ARDITI,
    guessed: 'how thick its collar is, the shape of its dome, and the hole in which the bulb goes',
  },
  'shade-ring-e27-47mm': ring(47, 9, '272'),
  'shade-ring-e27-57mm': ring(57, 12, '273'),
};
