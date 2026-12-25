// Screens.
import { corners, type LibraryPart, type Lump, type PartTable, type XY } from './shape';
import { at, four, mm, sizes } from './small';

function touchScreen(inch: 5 | 7, glass: XY, corner: number, view: XY, body: XY, low: number, back: number, holes: XY): LibraryPart {
  return {
    label: `Raspberry Pi Touch Display 2, ${inch} inch`,
    group: 'Screens',
    words: 'touchscreen touch screen display monitor panel LCD Raspberry Pi',
    sits: 'behind',
    solids: [
      { from: -0.7, to: 0, box: glass, corner },
      { from: -back, to: -0.6, box: body, at: [0, low] },
      ...corners(24.5, 29).map(([x, y]): Lump => ({ from: -back - 8.5, to: 0.1 - back, round: 5, at: [x, y - 8.79] })),
      ...corners(holes[0] / 2, holes[1] / 2).map(([x, y]): Lump => ({ from: -back - 3, to: 0.1 - back, box: [12, 7], at: [x, y] })),
    ],
    cuts: [
      ...corners(24.5, 29).map(([x, y]) => ({ from: -back - 9, to: -back - 2.5, round: 2.5, at: [x, y - 8.79] as const })),
      ...corners(holes[0] / 2, holes[1] / 2).map((at) => ({ from: -back - 4, to: -back - 0.5, round: 2.5, at })),
    ],
    screws: { size: 'M2.5', at: corners(holes[0] / 2, holes[1] / 2), into: 'part', back: true },
    openings: [{ box: [view[0] + 1, view[1] + 1] }],
    note: `it stands upright; a Raspberry Pi 4 or 5 goes on its 4 posts with M2.5 screws: at (0, -18.79, -${(back + 8.5).toFixed(2)}) from the place of the screen, facing: -Z, turn: 90 deg`,
    source: 'https://pip-assets.raspberrypi.com/categories/1083-raspberry-pi-touch-display-2/documents/RP-009106-MM-8-touch-display-2-product-brief.pdf',
    guessed: 'the size of its four brackets, how deep the threads go, and that the picture is in the middle of the glass, which was measured off the drawing',
  };
}

/** A screen on a board by Adafruit. All in inches from the middle of its four holes, but for `glass.thick` and `deep`, which are in mm. */
interface Module {
  readonly label: string;
  readonly words: string;
  /** The pieces of the outline of the board. */
  readonly board: readonly { readonly size: XY; readonly at?: XY }[];
  readonly holes: readonly XY[];
  readonly glass: { readonly size: XY; readonly at?: XY; readonly thick: number };
  /** What to show of it. */
  readonly view: { readonly size: XY; readonly at?: XY };
  /** From the front of the glass to the back of the highest piece behind it. */
  readonly deep: number;
  readonly guide: string;
  readonly guessed?: string;
  readonly note?: string;
}

function screen(m: Module): LibraryPart {
  const { thick } = m.glass;
  const holes = m.holes.map(at);
  const first = sizes(m.board[0]!.size);
  return {
    label: m.label,
    group: 'Screens',
    words: `display screen Adafruit ${m.words}`,
    sits: 'behind',
    solids: [
      { from: -thick, to: 0, box: sizes(m.glass.size), at: at(m.glass.at ?? [0, 0]) },
      ...m.board.map((b): Lump => ({ from: -thick - 1.6, to: 0.1 - thick, box: sizes(b.size), at: at(b.at ?? [0, 0]), corner: 2 })),
      { from: -m.deep, to: -thick - 1.5, box: [Number((first[0] * 0.55).toFixed(2)), Number((first[1] * 0.5).toFixed(2))], at: at(m.board[0]!.at ?? [0, 0]) },
    ],
    cuts: holes.map((p) => ({ from: -thick - 3, to: 1 - thick, round: 2.54, at: p })),
    screws: { size: 'M2.5', at: holes, back: true },
    openings: [{ box: [mm(m.view.size[0]) + 0.6, mm(m.view.size[1]) + 0.6], at: at(m.view.at ?? [0, 0]) }],
    note: [`its board goes on 4 posts on the back of the panel, ${thick} high, with screws from behind`, m.note].filter((x) => x).join('; '),
    source: `https://learn.adafruit.com/${m.guide}`,
    guessed: ['how thick the glass and the board are, of the height that the shop gives, and the size of the pieces behind it', m.guessed].filter((x) => x).join(', '),
  };
}

const PHOTO = 'where the picture is on the board, which was measured from a photo';

export const SCREENS: PartTable = {
  'touch-display-7': touchScreen(7, [120.24, 189.32], 8, [88, 155], [99.71, 168.55], 3.935, 6.42, [70.71, 140]),
  'touch-display-5': touchScreen(5, [91.46, 143.4], 5, [63.1, 110.4], [72.96, 122.74], 2.47, 7.4, [51, 103.7]),
  'oled-0.96': screen({ label: 'OLED screen, 0.96 inch, 128 x 64 (Adafruit)', words: 'SSD1306 monochrome I2C SPI STEMMA QT small', board: [{ size: [1.15, 1.05], at: [0, 0.1] }, { size: [0.2, 1.25], at: [-0.475, 0] }, { size: [0.2, 1.25], at: [0.475, 0] }], holes: four(0.95, 1.05), glass: { size: [1.05, 0.76], at: [0, 0.054], thick: 1.6 }, view: { size: [1.0, 0.52], at: [0, 0.132] }, deep: 6.2, guide: 'monochrome-oled-breakouts', guessed: PHOTO, note: 'the common one with 4 pins, of no known make, has another board and other holes' }),
  'oled-1.3': screen({ label: 'OLED screen, 1.3 inch, 128 x 64 (Adafruit)', words: 'SSD1306 monochrome I2C SPI STEMMA QT', board: [{ size: [1.4, 1.11], at: [0, 0.095] }, { size: [0.2, 1.3], at: [-0.6, 0] }, { size: [0.2, 1.3], at: [0.6, 0] }], holes: four(1.2, 1.1), glass: { size: [1.36, 0.91], thick: 1.6 }, view: { size: [1.2, 0.62], at: [0, 0.09] }, deep: 6.2, guide: 'monochrome-oled-breakouts', guessed: PHOTO }),
  'oled-0.91': screen({ label: 'OLED screen, 0.91 inch, 128 x 32 (Adafruit)', words: 'SSD1306 monochrome I2C STEMMA QT small narrow', board: [{ size: [1.3, 0.86] }], holes: four(1.1, 0.65), glass: { size: [1.18, 0.45], at: [-0.026, 0], thick: 1.4 }, view: { size: [1.1, 0.4], at: [-0.026, 0] }, deep: 6, guide: 'monochrome-oled-breakouts', guessed: 'that nearly all of its glass is shown' }),
  'tft-1.3': screen({ label: 'Colour screen, 1.3 inch, 240 x 240 (Adafruit)', words: 'TFT LCD IPS ST7789 color square microSD', board: [{ size: [1.1, 1.4] }, { size: [1.5, 0.2], at: [0, -0.6] }, { size: [1.5, 0.2], at: [0, 0.6] }], holes: four(1.3, 1.2), glass: { size: [1.03, 1.15], at: [0, 0.089], thick: 1.7 }, view: { size: [0.93, 0.93], at: [0, 0.03] }, deep: 5.3, guide: 'adafruit-1-3-and-1-54-240-x-240-wide-angle-tft-lcd-displays', guessed: 'the place of the glass, measured from the drawing', note: 'its pins are along the lower edge; it is also sold bare' }),
  'tft-1.54': screen({ label: 'Colour screen, 1.54 inch, 240 x 240 (Adafruit)', words: 'TFT LCD IPS ST7789 color square microSD', board: [{ size: [1.25, 1.72] }, { size: [1.65, 0.2], at: [0, -0.76] }, { size: [1.65, 0.2], at: [0, 0.76] }], holes: four(1.45, 1.52), glass: { size: [1.25, 1.37], at: [0, 0.032], thick: 1.9 }, view: { size: [1.09, 1.09], at: [0, -0.058] }, deep: 5.5, guide: 'adafruit-1-3-and-1-54-240-x-240-wide-angle-tft-lcd-displays', guessed: 'how far apart its holes are from top to bottom (38.6) and the place of the glass, both measured from the drawing', note: 'its pins are along the lower edge' }),
  'tft-2.0': screen({ label: 'Colour screen, 2.0 inch, 320 x 240 (Adafruit)', words: 'TFT LCD IPS ST7789 color microSD', board: [{ size: [1.4, 2.33] }], holes: [[-0.6, 1.065], [0.6, 1.065]], glass: { size: [1.37, 1.89], at: [0, 0.01], thick: 1.5 }, view: { size: [1.22, 1.65], at: [0, 0.086] }, deep: 5, guide: '2-0-inch-320-x-240-color-ips-tft-display', note: 'it has two holes, along its upper edge, so hold its lower edge too; the newer version with a camera cable socket may differ' }),
  'tft-1.8': screen({ label: 'Colour screen, 1.8 inch, 160 x 128 (Adafruit)', words: 'TFT LCD ST7735 color microSD', board: [{ size: [1.35, 2.2] }], holes: four(1.15, 2), glass: { size: [1.34, 1.83], thick: 2.6 }, view: { size: [1.24, 1.49], at: [0, 0.087] }, deep: 6.5, guide: '1-8-tft-display', guessed: PHOTO }),
  'tft-2.4-touch': screen({ label: 'Colour touch screen, 2.4 inch, 320 x 240 (Adafruit)', words: 'TFT LCD ILI9341 touchscreen color microSD', board: [{ size: [2.07, 2.45] }], holes: four(1.87, 2.25), glass: { size: [1.68, 2.37], thick: 4 }, view: { size: [1.48, 1.96], at: [0, 0.116] }, deep: 7.9, guide: 'adafruit-2-4-color-tft-touchscreen-breakout', guessed: `${PHOTO}, and how deep it is behind the board (as the 2.8 inch one)` }),
  'tft-2.8-touch': screen({ label: 'Colour touch screen, 2.8 inch, 320 x 240 (Adafruit)', words: 'TFT LCD ILI9341 touchscreen color microSD', board: [{ size: [2, 3.2] }, { size: [2.46, 0.2], at: [0, -1.5] }, { size: [2.46, 0.2], at: [0, 1.5] }], holes: four(2.25, 3), glass: { size: [2, 2.74], thick: 4 }, view: { size: [1.78, 2.34], at: [0, 0.108] }, deep: 7.9, guide: 'adafruit-2-dot-8-color-tft-touchscreen-breakout-v2' }),
  'tft-3.5-touch': screen({ label: 'Colour touch screen, 3.5 inch, 480 x 320 (Adafruit)', words: 'TFT LCD HX8357 touchscreen color microSD', board: [{ size: [2.2, 3.8] }, { size: [2.6, 0.2], at: [0, -1.8] }, { size: [2.6, 0.2], at: [0, 1.8] }], holes: four(2.4, 3.6), glass: { size: [2.2, 3.35], thick: 4 }, view: { size: [1.96, 2.92], at: [0, 0.108] }, deep: 7.9, guide: 'adafruit-3-5-color-320x480-tft-touchscreen-breakout', guessed: `${PHOTO}, and how deep it is behind the board (as the 2.8 inch one)` }),
  'e-paper-1.54': screen({ label: 'E-paper screen, 1.54 inch, 200 x 200 (Adafruit)', words: 'eInk e-ink ePaper SSD1681 black white square microSD', board: [{ size: [1.3, 1.7] }, { size: [1.7, 0.2], at: [0, -0.75] }, { size: [1.7, 0.2], at: [0, 0.75] }], holes: four(1.5, 1.5), glass: { size: [1.25, 1.47], at: [0, 0.087], thick: 1.1 }, view: { size: [1.09, 1.09], at: [0, -0.024] }, deep: 4.8, guide: 'adafruit-1-54-eink-display-breakouts', guessed: PHOTO }),
  'e-paper-2.13': screen({ label: 'E-paper screen, 2.13 inch, 250 x 122 (Adafruit)', words: 'eInk e-ink ePaper SSD1680 black white microSD', board: [{ size: [2.4, 1.55] }], holes: four(2.2, 1.35), glass: { size: [2.33, 1.15], thick: 1.1 }, view: { size: [1.96, 0.98], at: [0.09, 0] }, deep: 5.3, guide: 'adafruit-2-13-eink-display-breakouts-and-featherwings', guessed: PHOTO }),
  'waveshare-lcd-2': {
    label: 'Colour screen, 2 inch, 320 x 240 (Waveshare)', group: 'Screens', words: 'TFT LCD IPS ST7789 color display module', sits: 'behind',
    solids: [
      { from: -2.4, to: 0, box: [47.83, 34.6] }, { from: -4, to: -2.3, box: [58, 35], corner: 2.5 },
      ...corners(26.5, 15).map((at): Lump => ({ from: -10, to: -3.9, round: 4, at })), { from: -9.6, to: -3.9, box: [6.5, 20], at: [21.6, 0] },
    ],
    cuts: corners(26.5, 15).map((at) => ({ from: -11, to: -4, round: 2, at })),
    screws: { size: 'M2', at: corners(26.5, 15), into: 'part', back: true },
    openings: [{ box: [41.8, 31.6], at: [1.7, 0] }],
    note: 'it lies on its long side; screws M2 from behind go into its four pillars, 6 long, on which it can stand on a back wall; the heads of the screws at its corners stand a little in front of its board',
    source: 'https://files.waveshare.com/upload/6/6d/2inch_LCD_Module_2D_Drawing.pdf', guessed: 'how much of its 4 is glass and how much board, how wide its pillars are, and the place of its picture and its socket, measured off the drawing',
  },
};
