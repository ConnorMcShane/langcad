// Battery holders. They have no screw holes that are documented: they lie in a pocket of their size, or are held with tape.
import type { LibraryPart, PartTable, XY } from './shape';

const holder = (item: string, label: string, words: string, size: XY, high: number): LibraryPart => ({
  label: `${label} (Pololu ${item})`, group: 'Power', words: `battery holder box case batteries cells ${words}`, sits: 'flat',
  solids: [{ from: 0, to: high, box: size, corner: 1 }],
  note: 'it has two wires of 150; batteries may stand a little out of it; make a pocket for it with 0.5 of room on each side, or tape it down; other makers differ by a few mm',
  source: `https://www.pololu.com/product/${item}`,
  guessed: 'its shape is drawn as a plain block, and its maker gives no screw holes',
});

export const BATTERIES: PartTable = {
  'battery-holder-2xaa': holder('1150', 'Battery holder for 2 AA', 'penlite 3V', [59, 32], 15),
  'battery-holder-4xaa': holder('1153', 'Battery holder for 4 AA, in one layer', 'penlite 6V', [63, 58], 16),
  'battery-holder-4xaa-long': holder('1770', 'Battery holder for 4 AA, two and two in line', 'penlite 6V', [106, 32], 15),
  'battery-holder-2xaa-switch': holder('1160', 'Battery box for 2 AA, closed, with a switch', 'penlite 3V enclosed on off', [69, 34], 19),
  'battery-holder-2xaaa': holder('1141', 'Battery holder for 2 AAA', '3V', [53, 24], 13),
  'battery-holder-4xaaa': holder('1145', 'Battery holder for 4 AAA', '6V', [53, 50], 13),
};
