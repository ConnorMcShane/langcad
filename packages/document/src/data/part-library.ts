// Parts to buy that are looked up by name: controls, lights, boards and screens. Sizes in millimetres, as plain data (ADR-032).
//
// Every entry names the drawing its sizes were read from, on 2026-12-24. `guessed` says what was not in that drawing. A part without a
// drawing that gives its fixing is left out. These are for fit: the look is plain, and nothing here is about circuits.
//
// Each part has its own axes: z = 0 is where it sits, and it looks towards +z, x to the right and y up as you look at it.

import { MOTORS } from './standard-parts';

type XY = readonly [number, number];

/** A piece of a bought part, along its own z. `dome` rounds the upper end off. */
export type Lump = { readonly from: number; readonly to: number; readonly at?: XY } & ({ readonly box: XY; readonly corner?: number } | { readonly round: number; readonly dome?: true });
export type Opening = { readonly at?: XY } & ({ readonly box: XY } | { readonly round: number });

/** A socket at an edge of a board: which edge, how far along it from the middle, how wide, and how high it stands above the board. */
export interface Port {
  readonly name: string;
  readonly edge: 'left' | 'right' | 'front' | 'back';
  readonly at: number;
  readonly wide: number;
  readonly high: number;
}

export interface LibraryPart {
  readonly label: string;
  readonly group: 'Controls' | 'Lights' | 'Boards' | 'Screens';
  /** Other words people use for it. */
  readonly words: string;
  /**
   * `behind`: it sits against the back of a panel and looks out through it. `into`: it goes into the panel from the front and rests on it.
   * `on`: a board that lies on posts.
   */
  readonly sits: 'behind' | 'into' | 'on';
  readonly solids: readonly Lump[];
  /** Taken out of the solids. */
  readonly cuts?: readonly ({ readonly from: number; readonly to: number; readonly at: XY } & ({ readonly round: number } | { readonly box: XY }))[];
  /** Its screws, and the places of their holes. `into: 'part'` means that the thread is in the part itself. */
  readonly screws?: { readonly size: string; readonly at: readonly XY[]; readonly into?: 'part'; readonly back?: true };
  /** What to cut in the panel, with a little room. */
  readonly openings?: readonly Opening[];
  /** The thickest panel it can be used with. */
  readonly panel?: number;
  /** A shaft that takes a knob: how wide, how far it stands out, how deep its flat is, which is on its +y side near the end. */
  readonly shaft?: { readonly across: number; readonly high: number; readonly flat: number };
  readonly ports?: readonly Port[];
  /** What else to know, in a few words. */
  readonly note?: string;
  readonly source: string;
  readonly guessed?: string;
}

const corners = (x: number, y: number): XY[] => [[-x, -y], [x, -y], [x, y], [-x, y]];

/** The ports as solids on a board: `deep` is how far each goes in from its edge, `out` how far it stands over it. */
function sockets(board: XY, thick: number, ports: readonly (Port & { readonly deep: number; readonly out: number })[]): Lump[] {
  return ports.map((p) => {
    const long = p.deep + p.out;
    const side = p.edge === 'left' || p.edge === 'front' ? -1 : 1;
    const across = p.edge === 'left' || p.edge === 'right';
    const mid = side * (board[across ? 0 : 1] / 2 + (p.out - p.deep) / 2);
    return { from: thick - 0.1, to: thick + p.high, box: across ? [long, p.wide] : [p.wide, long], at: across ? [mid, p.at] : [p.at, mid] };
  });
}

function board(size: XY, thick: number, corner: number, screws: { readonly size: string; readonly across: number; readonly at: readonly XY[] }, ports: readonly (Port & { readonly deep: number; readonly out: number })[], more: readonly Lump[] = []): Pick<LibraryPart, 'sits' | 'solids' | 'cuts' | 'screws' | 'ports'> {
  return {
    sits: 'on',
    solids: [{ from: 0, to: thick, box: size, corner }, ...sockets(size, thick, ports), ...more],
    cuts: screws.at.map((at) => ({ from: -1, to: thick + 1, round: screws.across, at })),
    screws: { size: screws.size, at: screws.at },
    ports: ports.map(({ name, edge, at, wide, high }) => ({ name, edge, at, wide, high })),
  };
}

/** The four holes of a full-size Raspberry Pi, from its middle. */
const PI_HOLES: readonly XY[] = [[-39, -24.5], [19, -24.5], [19, 24.5], [-39, 24.5]];
const PI_PINS: Lump = { from: 1.4, to: 10, box: [50.8, 5], at: [-10, 24.5] };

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

export const PART_LIBRARY: Readonly<Record<string, LibraryPart>> = {
  'potentiometer-16mm': {
    label: 'Potentiometer, 16 mm, 6 mm shaft',
    group: 'Controls',
    words: 'pot knob dial volume rotary control Alpha RV16',
    sits: 'behind',
    solids: [{ from: -9.1, to: 0, round: 17 }, { from: -3.8, to: -1, box: [12.5, 13.5], at: [0, -6.75] }, { from: -0.1, to: 6.5, round: 7 }, { from: -0.1, to: 2, box: [1.2, 2.8], at: [-7.8, 0] }, { from: 6.4, to: 15, round: 6 }],
    cuts: [{ from: 8, to: 16, box: [8, 2], at: [0, 2.5] }],
    openings: [{ round: 7.5 }, { round: 3, at: [-7.8, 0] }],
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
    words: 'button push mechanical keyboard key keycap Cherry MX2A pad tactile',
    sits: 'into',
    solids: [{ from: -5, to: 0.1, box: [13.9, 13.9] }, { from: 0, to: 6.6, box: [15.6, 15.6], corner: 1 }, { from: 6.5, to: 10.2, round: 5.5 }, { from: -8.3, to: -4.9, round: 4 }],
    openings: [{ box: [14, 14] }],
    note: 'it clips into a plate of 1.5: make a thicker panel 1.5 thin round the hole. Keys are 19.05 apart. The key goes down 4',
    source: 'https://cdn.sparkfun.com/assets/a/9/b/6/2/MX2A_RED-Datasheet-EN_US.pdf',
    guessed: 'how its height of 18.5 is shared above and below the plate, and the 19.05; its hole and its plate are from pages by keyboard builders that quote Cherry',
  },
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
  'raspberry-pi-5': {
    label: 'Raspberry Pi 5',
    group: 'Boards',
    words: 'computer single board RPi Pi5',
    ...board([85, 56], 1.5, 3, { size: 'M2.5', across: 2.7, at: PI_HOLES }, [
      { name: 'USB-C power', edge: 'front', at: -31.3, wide: 9, high: 3.2, deep: 6, out: 1.2 },
      { name: 'micro HDMI', edge: 'front', at: -16.7, wide: 7, high: 3.4, deep: 6, out: 1.2 },
      { name: 'micro HDMI', edge: 'front', at: -3.3, wide: 7, high: 3.4, deep: 6, out: 1.2 },
      { name: 'Ethernet', edge: 'right', at: -17.8, wide: 16, high: 13.5, deep: 18, out: 3 },
      { name: 'USB', edge: 'right', at: 1.1, wide: 15, high: 16, deep: 15, out: 3 },
      { name: 'USB', edge: 'right', at: 19, wide: 15, high: 16, deep: 15, out: 3 },
    ], [PI_PINS]),
    note: 'its pins stand 8.5 high along the back; its power button is on the left edge at y = -9.6; it gets hot: leave air above it, and more for a cooler',
    source: 'https://datasheets.raspberrypi.com/rpi5/raspberry-pi-5-mechanical-drawing.pdf',
    guessed: 'how wide and how deep the sockets are, how high USB and Ethernet are (as on the Pi 4), and how thick the board is',
  },
  'raspberry-pi-4': {
    label: 'Raspberry Pi 4 Model B',
    group: 'Boards',
    words: 'computer single board RPi Pi4',
    ...board([85, 56], 1.5, 3, { size: 'M2.5', across: 2.7, at: PI_HOLES }, [
      { name: 'USB-C power', edge: 'front', at: -31.3, wide: 9, high: 3.2, deep: 6, out: 1.2 },
      { name: 'micro HDMI', edge: 'front', at: -16.5, wide: 7, high: 3, deep: 6, out: 1.2 },
      { name: 'micro HDMI', edge: 'front', at: -3, wide: 7, high: 3, deep: 6, out: 1.2 },
      { name: 'audio jack', edge: 'front', at: 11.5, wide: 7, high: 6, deep: 12, out: 2.5 },
      { name: 'USB', edge: 'right', at: -19, wide: 15, high: 16, deep: 15, out: 3 },
      { name: 'USB', edge: 'right', at: -1, wide: 15, high: 16, deep: 15, out: 3 },
      { name: 'Ethernet', edge: 'right', at: 17.75, wide: 16, high: 13.5, deep: 18, out: 3 },
    ], [PI_PINS]),
    note: 'its pins stand 8.5 high along the back',
    source: 'https://datasheets.raspberrypi.com/rpi4/raspberry-pi-4-mechanical-drawing.pdf',
    guessed: 'how wide and how deep the sockets are, how far they stand over the edge, and how thick the board is',
  },
  'raspberry-pi-pico': {
    label: 'Raspberry Pi Pico',
    group: 'Boards',
    words: 'microcontroller micro controller RP2040 RPi',
    ...board([21, 51], 1, 0, { size: 'M2', across: 2.1, at: corners(5.7, 23.5) }, [{ name: 'micro USB', edge: 'back', at: 0, wide: 8, high: 2.8, deep: 4.3, out: 1.3 }]),
    note: 'pins that are soldered on stand below it',
    source: 'https://pip-assets.raspberrypi.com/categories/610-raspberry-pi-pico/documents/RP-008308-DS-1-pico-product-brief.pdf',
    guessed: 'how high the socket is, how thick the board is, and the holes at the far end, taken as 2 from the edge like the near ones',
  },
  'arduino-uno': {
    label: 'Arduino Uno R3',
    group: 'Boards',
    words: 'microcontroller micro controller ATmega328',
    ...board([68.6, 53.4], 1.6, 0, { size: 'M3', across: 3.2, at: [[-19.06, 24.13], [31.74, 8.89], [31.74, -19.05], [-20.33, -24.13]] }, [
      { name: 'USB-B', edge: 'left', at: 11.4, wide: 12, high: 10.9, deep: 9.9, out: 6.2 },
      { name: 'power jack', edge: 'left', at: -19.1, wide: 9, high: 11, deep: 12, out: 1.8 },
    ], [{ from: 1.5, to: 10.1, box: [45, 2.5], at: [7.5, 24.1] }, { from: 1.5, to: 10.1, box: [36, 2.5], at: [11.7, -24.1] }]),
    note: 'its rows of pins stand 8.5 high',
    source: 'https://docs.arduino.cc/resources/datasheets/A000066-datasheet.pdf',
    guessed: 'its outline (from shops), the place and size of its sockets and pin rows, and the hole at the front left, whose place along x is not in the drawing',
  },
  'touch-display-7': touchScreen(7, [120.24, 189.32], 8, [88, 155], [99.71, 168.55], 3.935, 6.42, [70.71, 140]),
  'touch-display-5': touchScreen(5, [91.46, 143.4], 5, [63.1, 110.4], [72.96, 122.74], 2.47, 7.4, [51, 103.7]),
};

const n = (x: number): string => String(Number(x.toFixed(2)) + 0);
const spot = ([x, y]: XY = [0, 0]): string => `(${n(x)}, ${n(y)})`;

/** What to know of a part to design round it, in words: from the same data that draws it. */
export function describePart(id: string): string {
  const p = PART_LIBRARY[id];
  return p ? describeShape(p) : '';
}

/** What fits a part, whether it is in the library or the user's own. */
export type PartShape = Pick<LibraryPart, 'label' | 'sits' | 'solids' | 'openings' | 'screws' | 'panel' | 'shaft' | 'ports' | 'note'>;

/** A part that the user saved (ADR-034). `solids` is the box round it; its real shape is the stored STEP file. */
export interface OwnPart extends PartShape {
  readonly id: string;
  readonly words: string;
  readonly file: { readonly sha256: string };
}

export function ownPartCall(p: OwnPart): string {
  return `part("${p.label}", sha256: "${p.file.sha256}")`;
}

function describeShape(p: PartShape): string {
  const [low, high] = [Math.min(...p.solids.map((s) => s.from)), Math.max(...p.solids.map((s) => s.to))];
  const reach = (k: 0 | 1, s: -1 | 1): number => s * Math.max(...p.solids.map((x) => s * (x.at?.[k] ?? 0) + ('round' in x ? x.round : x.box[k]) / 2));
  const seat = { behind: 'at is on the back of the panel and it looks out through it, towards facing', into: 'at is on the front of the panel, it goes in from there', on: 'at is the middle of its underside, which lies on posts of 4 or higher' }[p.sits];
  const said = [
    `x ${n(reach(0, -1))} to ${n(reach(0, 1))}, y ${n(reach(1, -1))} to ${n(reach(1, 1))}, ${n(-low)} behind at and ${n(high)} in front`,
    seat,
    p.openings && `cut in the panel: ${p.openings.map((o) => `${'round' in o ? `round ${n(o.round)}` : `${n(o.box[0])} x ${n(o.box[1])}`} at ${spot(o.at)}`).join(', ')}`,
    p.panel && `panel up to ${p.panel} thick`,
    p.screws && `${p.screws.size} screws${p.screws.back ? ' from behind' : ''}${p.screws.into ? ', into threads of the part,' : ''} at ${p.screws.at.map((x) => spot(x)).join(', ')}`,
    p.shaft && `shaft ${p.shaft.across}, its end ${p.shaft.high} in front of at, with a flat ${p.shaft.flat} deep on its +y side`,
    p.ports && `sockets, each with its middle along that edge: ${p.ports.map((s) => `${s.name} ${s.edge} ${s.edge === 'left' || s.edge === 'right' ? 'y' : 'x'} = ${n(s.at)}, ${s.wide} wide, ${s.high} high`).join('; ')}`,
    p.note,
  ];
  return `${p.label}. In mm, with facing: Z: ${said.filter((x) => x).join('. ')}.`;
}

export interface FoundPart {
  /** The words that put it in a program. */
  readonly call: string;
  readonly label: string;
  readonly about: string;
}

const plain = (x: string): string[] => x.toLowerCase().split(/[^a-z0-9.]+/).filter((w) => w !== '');

/** The parts that a few words mean, the best first. No words give all of them. Motors are found too, with the step that makes them. */
export function searchParts(query: string, own: readonly OwnPart[] = []): FoundPart[] {
  const all = [
    ...own.map((p) => ({ call: ownPartCall(p), label: p.label, about: `The person's own part. ${describeShape(p)}`, names: plain(p.label), others: plain(`${p.words} own`) })),
    ...Object.entries(PART_LIBRARY).map(([id, p]) => ({ call: `part("${id}")`, label: p.label, about: describePart(id), names: plain(`${id} ${p.label}`), others: plain(`${p.words} ${p.group}`) })),
    ...Object.entries(MOTORS).map(([id, m]) => ({ call: `motor("${id}")`, label: m.label, about: `${m.label}. In mm: ${m.room}.`, names: plain(`${id} ${m.label}`), others: ['motor'] })),
  ];
  const asked = plain(query).filter((w) => !['a', 'an', 'the', 'for', 'with', 'and', 'or', 'of', 'mm'].includes(w)).map((w) => (w.length > 3 ? w.replace(/s$/, '') : w));
  const hit = (words: readonly string[], w: string): number => (words.includes(w) ? 1 : w.length > 2 && words.some((x) => x.startsWith(w)) ? 0.7 : 0);
  const marked = all.map((p) => ({ p, mark: asked.reduce((sum, w) => sum + Math.max(3 * hit(p.names, w), 2 * hit(p.others, w)), 0) }));
  const best = Math.max(...marked.map((m) => m.mark));
  return marked.filter((m) => asked.length === 0 || (m.mark > 0 && m.mark >= best / 2)).sort((a, b) => b.mark - a.mark).map(({ p: { call, label, about } }) => ({ call, label, about }));
}

/** The part a name means: "Raspberry Pi 5" and "raspberry_pi_5" are the same. */
export function partNamed(name: string): string | undefined {
  const flat = (x: string): string => x.toLowerCase().replace(/[^a-z0-9]/g, '');
  return Object.entries(PART_LIBRARY).find(([id, p]) => flat(id) === flat(name) || flat(p.label) === flat(name))?.[0];
}
