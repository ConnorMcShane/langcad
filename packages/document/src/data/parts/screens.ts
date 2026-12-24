// Screens.
import { corners, type LibraryPart, type Lump, type PartTable, type XY } from './shape';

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

export const SCREENS: PartTable = {
  'touch-display-7': touchScreen(7, [120.24, 189.32], 8, [88, 155], [99.71, 168.55], 3.935, 6.42, [70.71, 140]),
  'touch-display-5': touchScreen(5, [91.46, 143.4], 5, [63.1, 110.4], [72.96, 122.74], 2.47, 7.4, [51, 103.7]),
};
