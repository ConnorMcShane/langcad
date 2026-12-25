// Switches: with a lever, a rocker, a toggle. From the drawings on the pages of Pololu, which sells them.
import type { LibraryPart, PartTable } from './shape';

const PAGE = 'https://www.pololu.com/product/';

/** A small switch with a lever, on its side: its two screw holes are on the x axis, its lever is at +y and its tags at -y. */
const snap = (item: string, label: string, words: string, long: number, hole: number, lever: readonly [number, number, number], pressed: number, note = ''): LibraryPart => ({
  label: `${label} (Pololu ${item})`, group: 'Controls', words: `micro switch microswitch snap action limit end stop endstop bump lever SPDT ${words}`, sits: 'flat',
  solids: [
    { from: 0, to: 6.4, box: [long, 10.2], at: [0, 2.2] },
    { from: 1.2, to: 5.2, box: [lever[1] - lever[0], lever[2] - 7.2], at: [(lever[0] + lever[1]) / 2, (lever[2] + 7.2) / 2] },
    ...[-8.1, 0.7, 8].map((x) => ({ from: 1.6, to: 4.8, box: [0.6, 3.6] as const, at: [x, -4.6] as const })),
  ],
  cuts: [-4.75, 4.75].map((x) => ({ from: -1, to: 7.4, round: hole, at: [x, 0] as const })),
  screws: { size: 'M2', at: [[-4.75, 0], [4.75, 0]] },
  note: `its lever is drawn as the room in which it moves: its end is at y = ${lever[2]} when free and at about y = ${pressed} when it switches${note}`,
  source: PAGE + item,
  guessed: 'how thick its tags are',
});

export const SWITCHES: PartTable = {
  'microswitch-lever': snap('1402', 'Microswitch with a lever of 16.7 mm', '', 20, 2.4, [-6.95, 9.75, 12], 9.6),
  'microswitch-long-lever': snap('1403', 'Microswitch with a long lever of 50 mm', 'whisker', 20, 2.4, [-6.85, 43.15, 17.7], 11),
  'microswitch-bump-lever': snap('1405', 'Microswitch with a bump on its lever', 'roller', 19.8, 2.5, [-6.75, 11.75, 15.2], 12),
  'rocker-switch-19x13': {
    label: 'Rocker switch, opening 19 x 13 mm (Pololu 1406)', group: 'Controls', words: 'power on off switch rocker SPDT snap in panel KCD1', sits: 'into',
    solids: [{ from: 0, to: 2.1, box: [21.2, 15.1] }, { from: 2, to: 5.6, box: [14, 9.2] }, { from: -11.1, to: 0.1, box: [18.7, 12.2] }, ...[-7.1, 0, 7.1].map((x) => ({ from: -20.3, to: -11, box: [0.6, 4.8] as const, at: [x, 0] as const }))],
    openings: [{ box: [18.8, 13] }],
    note: 'it is pressed into the panel and held by its two clips; leave 25 behind the panel with its wires; other makers have openings a little different',
    source: `${PAGE}1406`, guessed: 'how long its rocker is',
  },
  'toggle-switch-mini': {
    label: 'Toggle switch, small, 1/4 inch thread (Pololu 1407)', group: 'Controls', words: 'on off switch toggle lever SPDT panel MTS', sits: 'behind',
    solids: [{ from: -8.89, to: 0, box: [6.86, 12.7] }, { from: -0.1, to: 8.89, round: 6.35 }, { from: 8.8, to: 19.3, round: 2.92 }, ...[-4.7, 0, 4.7].map((y) => ({ from: -12.85, to: -8.8, box: [2.03, 0.76] as const, at: [0, y] as const }))],
    openings: [{ round: 6.6 }], panel: 5,
    note: 'a nut on its thread holds it; its lever moves along y',
    source: `${PAGE}1407`, guessed: 'the thickest panel (5, which leaves room for the nut)',
  },
};
