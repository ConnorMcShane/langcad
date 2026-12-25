// Lights.
import type { LibraryPart, PartTable } from './shape';
import { four, mm, small, span } from './small';

/** A ring of lights by Adafruit: how many, and how wide it is outside, inside and through the middles of its lights, in inches. */
function ring(count: number, out: number, inside: number, middle: number): LibraryPart {
  return {
    label: `NeoPixel ring, ${count} LEDs (Adafruit)`,
    group: 'Lights',
    words: 'WS2812 RGB addressable LED light circle lamp round',
    sits: 'flat',
    solids: [{ from: 0, to: 1.6, round: span(out) }, { from: 1.5, to: 3.2, round: span(middle + 0.2) }],
    cuts: [{ from: -1, to: 5, round: span(inside), at: [0, 0] }],
    note: `its lights look towards facing, on a circle ${mm(middle)} wide; it has no screw holes: a groove or some glue holds it`,
    source: 'https://learn.adafruit.com/adafruit-neopixel-uberguide',
    guessed: 'its lights are drawn as one ring, 1.6 high',
  };
}

/** A block of digits or lights on a board that drives it. It goes into an opening of the panel from behind, level with its front. */
function digits(label: string, words: string, size: readonly [number, number], holes: readonly (readonly [number, number])[], block: readonly [number, number], deep: number, guessed?: string): LibraryPart {
  const places = holes.map(([x, y]) => [mm(x), mm(y)] as const);
  return {
    label,
    group: 'Lights',
    words: `LED display backpack STEMMA QT I2C ${words}`,
    sits: 'behind',
    solids: [{ from: -deep, to: 0, box: block }, { from: -deep - 1.6, to: 0.1 - deep, box: [span(size[0]), span(size[1])], corner: 2 }, { from: -deep - 4.6, to: -deep - 1.5, box: [mm(size[0] * 0.8), mm(size[1] * 0.5)] }],
    cuts: places.map((at) => ({ from: -deep - 3, to: 1 - deep, round: 2.2, at })),
    screws: { size: 'M2', at: places, back: true },
    openings: [{ box: [block[0] - 1, block[1] - 1] }],
    note: `drawn with its front against the back of the panel; to have it level with the front, make the opening ${block[0] + 0.4} x ${block[1] + 0.4} and move it forward; its board goes on posts ${deep} high`,
    source: 'https://learn.adafruit.com/adafruit-led-backpack',
    guessed: ['how wide its holes are (2.2) and the pieces behind the board', guessed].filter((x) => x).join(', '),
  };
}

export const LIGHTS: PartTable = {
  'led-5mm': {
    label: 'LED, 5 mm',
    group: 'Lights',
    words: 'light lamp indicator diode Kingbright',
    sits: 'behind',
    solids: [{ from: -1, to: 0, round: 5.9 }, { from: -0.1, to: 7.6, round: 5, dome: true }, { from: -11, to: -0.9, box: [0.5, 0.5], at: [-1.27, 0] }, { from: -11, to: -0.9, box: [0.5, 0.5], at: [1.27, 0] }],
    openings: [{ round: 5.2 }],
    panel: 5,
    note: 'its legs are 27 or longer and are drawn 10 long, as after cutting',
    source: 'https://www.pdp8online.com/mfm/board/datasheets/Kingbright_WP7113LSRD.pdf',
  },
  'neopixel-ring-12': ring(12, 1.45, 0.92, 1.16),
  'neopixel-ring-16': ring(16, 1.75, 1.25, 1.49),
  'neopixel-ring-24': ring(24, 2.58, 2.06, 2.3),
  'neopixel-jewel': {
    label: 'NeoPixel jewel, 7 LEDs (Adafruit)',
    group: 'Lights',
    words: 'WS2812 RGB addressable LED light round lamp',
    sits: 'flat',
    solids: [{ from: 0, to: 1.6, round: 22.86 }, { from: 1.5, to: 3.2, round: 21 }],
    note: 'its lights look towards facing; its two holes are small and right at its edge, so it is better glued',
    source: 'https://learn.adafruit.com/adafruit-neopixel-uberguide',
    guessed: 'its lights are drawn as one disc, 1.6 high',
  },
  'neopixel-stick': {
    ...small({ label: 'NeoPixel stick, 8 LEDs (Adafruit)', group: 'Lights', words: 'WS2812 RGB addressable LED light bar row', size: [2, 0.4], holes: [], qt: false, more: [{ from: 1.5, to: 3.2, box: [49, 5.4], at: [0, -1.6] }], guide: 'adafruit-neopixel-uberguide' }),
    cuts: [{ from: -1, to: 3, round: 2.29, at: [-12.7, 3.05] }, { from: -1, to: 3, round: 2.29, at: [12.7, 3.05] }],
    screws: { size: 'M2', at: [[-12.7, 3.05], [12.7, 3.05]] },
    note: 'its lights look towards facing',
  },
  'neopixel-matrix-8x8': small({ label: 'NeoPixel matrix, 8 x 8 LEDs (Adafruit)', group: 'Lights', words: 'WS2812 RGB addressable LED light panel grid 64 NeoMatrix', size: [2.8, 2.8], holes: [[-1.3, -0.7], [-1.3, 0], [-1.3, 0.7], [1.3, -0.7], [1.3, 0], [1.3, 0.7]], qt: false, high: 3.3, more: [{ from: 1.5, to: 3.3, box: [62, 69] }], guide: 'adafruit-neopixel-uberguide', guessed: 'how wide its holes are, and that they are 0.1 inch from the edges', note: 'it has 6 more holes between its lights; its lights look towards facing' }),
  'rgb-matrix-13x9': small({ label: 'RGB LED matrix, 13 x 9, IS31FL3741 (Adafruit)', group: 'Lights', words: 'LED light panel grid STEMMA QT I2C', size: [1.54, 2.01], holes: [[-0.67, 0.61], [0.67, 0.61], [-0.67, -0.91], [0.67, -0.91]], qt: false, high: 4.6, more: [{ from: 1.5, to: 3.2, box: [38, 27.5], at: [0, -6.6] }, { from: 1.5, to: 4.6, box: [6, 4.5], at: [-13, 23] }, { from: 1.5, to: 4.6, box: [6, 4.5], at: [13, 23] }], guide: 'adafruit-is31fl3741', guessed: 'how far its holes are from the lower edge, measured from the drawing', note: 'its lights look towards facing; its two small sockets are at the back edge' }),
  'segment-display-0.56': digits('Number display, 4 digits, 0.56 inch (Adafruit)', '7-segment seven segment clock timer HT16K33', [1.97, 1.05], four(1.71, 0.89), [50.3, 19.05], 8, 'how deep the block of digits is'),
  'segment-display-0.54': digits('Letter display, 4 letters, 0.54 inch (Adafruit)', '14-segment alphanumeric quad text clock HT16K33', [2, 1.1], four(1.86, 0.94), [50.4, 21], 7),
  'led-matrix-8x8-1.2': digits('LED matrix, 8 x 8, 1.2 inch (Adafruit)', 'grid pixel dots face HT16K33 bicolor', [1.6, 1.26], four(1.44, 1.1), [32, 32], 8, 'how deep the block of lights is'),
  'led-matrix-8x8-0.8': digits('LED matrix, 8 x 8, 0.8 inch (Adafruit)', 'grid pixel dots face HT16K33 mini', [0.8, 1.1], four(0.54, 0.94), [20.3, 20.3], 6, 'how deep the block of lights is'),
};
