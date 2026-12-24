// The end of a ready-made lamp cord set, for making shades. Only the outside, for fit: people buy the certified set as a whole.
import type { LibraryPart, Lump, PartTable } from './shape';

const ARDITI = 'https://www.spotled.be/telechargement/Arditi/2013/Technical_2013_ENG_061-110_E27-E26-E40.pdf';
const SAFE = 'buy it as a certified set with cable, switch and plug on it, use a LED bulb, and keep printed parts away from the warm bulb';

const ring = (across: number, high: number, code: string): LibraryPart => ({
  label: `Shade ring E27, ${across} mm (Arditi ${code})`, group: 'Lights', words: 'lampshade nut collar', sits: 'flat',
  solids: [{ from: 0, to: 2, round: across }, { from: 1.9, to: high, round: 43 }],
  cuts: [{ from: -1, to: high + 1, round: 40, at: [0, 0] }],
  note: 'it screws on the thread of 40 x 2.5 of the holder and presses the shade against its collar; drawn with its wide side at the shade',
  source: ARDITI, guessed: 'how thick its wide side is',
});

/** A shape turned about z, from its outline: how high, and how wide there. */
const turned = (...outline: readonly (readonly [number, number])[]): Lump[] => outline.slice(1).map(([to, top], i) => ({ from: outline[i]![0] - (i > 0 ? 0.1 : 0), to, round: outline[i]![1], top }));
/** The lower side of a ball round `mid`, down to where it is `neck` wide. */
const under = (mid: number, across: number, neck: number): [number, number][] => {
  const least = Math.asin(neck / across);
  return [0, 1, 2, 3, 4].map((k) => { const a = least + ((Math.PI / 2 - least) * k) / 4; return [mid - (across / 2) * Math.cos(a), across * Math.sin(a)]; });
};
const bulb = (label: string, words: string, size: readonly [number, number], cap: readonly [number, number], solids: readonly Lump[], source: string): LibraryPart => ({
  label: `LED bulb ${label}, ${size[0]} x ${size[1]} mm (Philips)`, group: 'Lights', words: `lamp light bulb ${words}`, sits: 'flat', solids,
  note: `it stands on the end of its cap, which goes ${cap[1]} deep into a holder ${label.split(' ')[0]}; a bulb gets warm: leave air round it, at least 20 to a printed shade; other bulbs of this shape are up to 5 longer or shorter`,
  source, guessed: 'its outline between its widest place and its cap, and the size of its cap, measured off the drawing',
});
const SIGNIFY = 'https://www.signify.com/api/assets/v1/file/Signify/content/';
const FILAMENT = `${SIGNIFY}LP_CF_LEDFILAM_EU.en_NZ.PROF.CF/Localized_commercial_leaflet_Classic_filament_LEDbulbs_en_NZ.pdf`;
const globe = (label: string, across: number, long: number): LibraryPart => bulb(label, 'globe ball large round filament E26', [across, long], [26.5, 27],
  [...turned([0, 12], [4, 26.5], [27, 26.5], [28, 34], ...under(long - across / 2, across, 36)), { from: long - across / 2 - 0.1, to: long, round: across, dome: true }], FILAMENT);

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
  'lamp-holder-e14-flat-base': {
    label: 'Lamp holder E14 with a flat base, of a cord set with a switch (PLU45537)', group: 'Lights', words: 'lamp socket SES small edison screw bulb table lamp lampshade shade cord set cable set ready-made light fitting', sits: 'behind',
    solids: [{ from: -4, to: 0, round: 35 }, { from: -0.1, to: 56, round: 28 }],
    cuts: [{ from: 20, to: 57, round: 17, at: [0, 0] }],
    openings: [{ round: 28.6 }], panel: 45,
    note: 'it comes up through the bottom of a lamp of at most 45 thick, and a shade ring E14 holds it from above; its cable leaves at its base: give the lamp feet or a groove for it; it is sold wired, with a plug: do not take it apart, and use it only with an LED bulb',
    source: 'https://www.lampspares.co.uk/black-ses-flat-base-lampholder-in-line-switch', guessed: 'how thick its base is, out of its height of 60; the size and depth of the hole for the bulb; the hole in the lamp, 0.6 wider than its thread',
  },
  'lamp-holder-e14': {
    label: 'Lamp holder E14 of a cord set with a switch and two shade rings (PLU64974)', group: 'Lights', words: 'lamp socket SES small edison screw bulb pendant lampshade shade cord set cable set ready-made hanging light fitting', sits: 'flat',
    solids: [{ from: 0, to: 56.5, round: 28 }],
    cuts: [{ from: 16.5, to: 57.5, round: 17, at: [0, 0] }],
    note: 'its cable comes out of its lower end; it goes through a round hole of 28.6 in a shade, which is held between its two shade rings E14; it is sold wired, with a plug: do not take it apart, and use it only with an LED bulb',
    source: 'https://www.lampspares.co.uk/black-ses-lampholder-with-in-line-switch', guessed: 'that it is as wide all the way down; the size and depth of the hole for the bulb; the hole in the shade, 0.6 wider than its thread',
  },
  'shade-ring-e14-43mm': {
    label: 'Shade ring E14, 43 mm', group: 'Lights', words: 'lampshade nut collar SES small', sits: 'flat',
    solids: [{ from: 0, to: 2, round: 43 }, { from: 1.9, to: 15, round: 32 }],
    cuts: [{ from: -1, to: 16, round: 28, at: [0, 0] }],
    note: 'it screws on the thread of 28 of a holder E14 and presses on the shade; drawn with its wide side at the shade; two come with a cord set',
    source: 'https://www.lampspares.co.uk/black-ses-lampholder-with-in-line-switch', guessed: 'its height, which is that of the ring of 43 by Vimar (02129.B), and how thick its wide side and its collar are',
  },
  'bulb-e27-a60': bulb('E27 A60', 'normal pear standard E26 A19', [60, 107], [26.5, 27], [...turned([0, 12], [4, 26.5], [27, 26.5], [28, 34], [59, 60]), { from: 58.9, to: 107, round: 60, dome: true }], `${SIGNIFY}929003543502_EU.en_AA.PROF.FP/Localized_commercial_leaflet_929003543502_en_AA.pdf`),
  'bulb-e27-g93': globe('E27 G93', 95, 137),
  'bulb-e27-g120': globe('E27 G120', 124, 178),
  'bulb-e14-b35': bulb('E14 B35 candle', 'small flame chandelier', [35, 106], [14, 25], turned([0, 7], [3, 14], [25, 14], [26, 21], [55, 35], [80, 29], [96, 16], [106, 4]), `${SIGNIFY}929002966802_EU.en_ZA.PROF.FP/Localized_commercial_leaflet_929002966802_en_ZA.pdf`),
  'bulb-gu10': {
    label: 'LED spot GU10, 50 x 54 mm (Philips)', group: 'Lights', words: 'lamp light bulb spotlight PAR16 MR16 reflector downlight', sits: 'flat',
    solids: [...turned([7, 23.5], [30, 26], [51, 50], [54, 50]), ...[-5, 5].map((x): Lump => ({ from: 0, to: 7.1, round: 5, at: [x, 0] }))],
    note: 'it stands on its two pins, 10 apart, and shines along +z; it turns into a holder GU10; it gets warm: leave air round it',
    source: `${SIGNIFY}929001215268_EU.en_AA.PROF.FP/Localized_commercial_leaflet_929001215268_en_AA.pdf`, guessed: 'its outline behind its front and the size of its pins, measured off the drawing; the 10 between its pins is what its name says',
  },
};
