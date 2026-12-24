// Fans and blowers by Sunon. A fan of the same frame by another maker has the same holes.
import type { LibraryPart, PartTable, XY } from './shape';

const SUNON = 'https://sunon.ru/files/doc/cat_sunon/pdf/sunon_dc_brushless_fan_blower_240-e.pdf';

/** A square fan behind its panel. `holes`: how far apart, how wide, for which screw; small ones have three, and the wires leave at the fourth corner. */
const fan = (size: number, thick: number, holes: readonly [number, number, string], opening: number, three = false): LibraryPart => {
  const h = holes[0] / 2;
  const at: XY[] = [[h, -h], [h, h], [-h, h], ...(three ? [] : [[-h, -h] as const])];
  return {
    label: `Fan ${size} x ${size} x ${thick} mm (Sunon)`, group: 'Cooling', words: 'fan cooler cooling ventilator axial air 5V 12V computer case', sits: 'behind',
    solids: [{ from: -thick, to: 0, box: [size, size], corner: size / 14 }],
    cuts: [...at.map((a) => ({ from: -thick - 1, to: 1, round: holes[1], at: a })), { from: -1.5, to: 1, round: opening - 1, at: [0, 0] }, { from: -thick - 1, to: -thick + 1.5, round: opening - 1, at: [0, 0] }],
    screws: { size: holes[2], at }, openings: [{ round: opening }],
    note: `an arrow on it shows which way the air goes; leave ${size < 50 ? 5 : 10} free behind it, and close the opening with a grille of thin bars if fingers can reach it${three ? '; its fourth corner has no hole, there its wires leave' : ''}; its blades are not drawn`,
    source: SUNON, guessed: 'how round its corners are, and the opening, drawn round and inside the holes, where the maker shows a larger one with cut sides',
  };
};

const blower = (p: { readonly label: string; readonly box: XY; readonly mid: XY; readonly holes: readonly XY[]; readonly inlet: number; readonly guessed?: string }): LibraryPart => ({
  label: p.label, group: 'Cooling', words: 'fan radial centrifugal cooler cooling air 5V 12V 3D printer part cooling', sits: 'behind',
  solids: [{ from: -15, to: 0, box: p.box, at: p.mid }],
  cuts: [...p.holes.map((at) => ({ from: -16, to: 1, round: 4.5, at })), { from: -2, to: 1, round: p.inlet - 1, at: [0, 0] }],
  screws: { size: 'M4', at: p.holes }, openings: [{ round: p.inlet }],
  note: 'at is the middle of its inlet, in the panel; it blows out towards -y at the left half of that side; its housing is round there and is drawn as the block round it',
  source: SUNON, guessed: `where its outline lies round the inlet, read off the drawing by its scale${p.guessed ?? ''}`,
});

export const COOLING: PartTable = {
  'fan-20x8': fan(20, 8, [16.2, 2.5, 'M2'], 19, true),
  'fan-25x10': fan(25, 10, [20, 2.8, 'M2.5'], 24, true),
  'fan-30x10': fan(30, 10, [24, 3.2, 'M3'], 29, true),
  'fan-40x10': fan(40, 10, [32, 4.3, 'M4'], 38),
  'fan-40x20': fan(40, 20, [32, 4.3, 'M4'], 38),
  'fan-50x10': fan(50, 10, [40, 4.3, 'M4'], 48),
  'fan-60x10': fan(60, 10, [50, 4.3, 'M4'], 58),
  'fan-60x25': fan(60, 25, [50, 4.3, 'M4'], 58),
  'fan-80x25': fan(80, 25, [71.5, 4.3, 'M4'], 77),
  'fan-92x25': fan(92, 25, [82.5, 4.3, 'M4'], 89),
  'fan-120x25': fan(120, 25, [105, 4.3, 'M4'], 116),
  'blower-50x15': blower({ label: 'Blower 5015, 51 x 51 x 15 mm (Sunon)', box: [51.7, 51.6], mid: [-1.85, 1.5], holes: [[-23, 21], [20, -17.1]], inlet: 31.6, guessed: '; how wide its holes are, taken as on its bigger sister' }),
  'blower-60x15': blower({ label: 'Blower 6015, 60 x 60 x 15 mm (Sunon)', box: [60, 60], mid: [-3.2, 0.8], holes: [[-27, 25], [23, 25], [23, -25]], inlet: 42 }),
  'heat-sink-14x14': {
    label: 'Heat sink 14 x 14 x 6.5 mm, with pins (Fischer ICK S)', group: 'Cooling', words: 'heatsink cooler chip processor Raspberry Pi stepper driver aluminium', sits: 'flat',
    solids: [{ from: 0, to: 2, box: [14, 14] }, { from: 1.9, to: 6.5, box: [13, 13] }],
    note: 'it is glued on a chip with heat conducting tape; its pins are drawn as one block: leave air above it', source: 'https://www.tme.eu/Document/154b795e8cf8d7486c91b000f7652394/ICK%20S%2014%20X%2014%20X%206,5.pdf', guessed: 'how far its pins are from its edge',
  },
};
