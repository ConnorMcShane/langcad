// Small rails with their carriages, the aluminium profiles of 20 x 20, 20 x 40 and 30 x 30, and round USB-C sockets for a panel.
import { corners, type Cut, type LibraryPart, type PartTable, type XY } from './shape';

const HIWIN = 'https://damencnc.com/userdata/file/3455-3_HIWIN_MGN_and_MGW_Product_Catalog_2023.pdf';

/** The series MGN: a rail across and high, its holes (apart, head, how deep the head, hole), and what its carriages share (high with the rail, free below, wide, thread, how deep, apart in x). */
const SERIES = {
  7: { rail: [7, 4.8], holes: [15, 4.2, 2.3, 2.4], screw: 'M2', all: 8, free: 1.5, wide: 17, thread: 2, deep: 2.5, x: 12, lengths: [100, 150] },
  9: { rail: [9, 6.5], holes: [20, 6, 3.5, 3.5], screw: 'M3', all: 10, free: 2, wide: 20, thread: 3, deep: 3, x: 15, lengths: [150, 200, 300] },
  12: { rail: [12, 8], holes: [25, 6, 4.5, 3.5], screw: 'M3', all: 13, free: 3, wide: 27, thread: 3, deep: 3.5, x: 20, lengths: [150, 200, 300, 400] },
  15: { rail: [15, 10], holes: [40, 6, 4.5, 3.5], screw: 'M3', all: 16, free: 4, wide: 32, thread: 3, deep: 4, x: 25, lengths: [300, 400] },
} as const;
type Size = keyof typeof SERIES;

const rail = (size: Size, long: number): LibraryPart => {
  const { rail: [wide, high], holes: [apart, head, sunk, hole], screw, all } = SERIES[size];
  // As many holes as fit with at least 5 to each end (6 for the largest), and as much left at one end as at the other.
  const gaps = Math.floor((long - (size === 15 ? 12 : 10)) / apart);
  const at = Array.from({ length: gaps + 1 }, (_, i): XY => [0, (i - gaps / 2) * apart]);
  return {
    label: `Linear rail MGN${size}, ${long} mm`, group: 'Motion', words: `linear guide guideway slide MGN${size}R HIWIN 3D printer CNC`, sits: 'flat',
    solids: [{ from: 0, to: high, box: [wide, long] }],
    cuts: at.flatMap((p): Cut[] => [{ from: -1, to: high + 1, round: hole, at: p }, { from: high - sunk, to: high + 1, round: head, at: p }]),
    screws: { size: screw, at },
    note: `it runs along y; the top of its carriage is ${all} above its foot; the grooves at its sides are not drawn; other makers may leave more or less at the ends`, source: HIWIN,
  };
};

const carriage = (size: Size, kind: 'C' | 'H', long: number, y: number): LibraryPart => {
  const s = SERIES[size];
  const high = s.all - s.free;
  const at = corners(s.x / 2, y / 2);
  return {
    label: `Carriage MGN${size}${kind} for a linear rail MGN${size}`, group: 'Motion', words: `linear guide block slide bearing HIWIN 3D printer CNC ${kind === 'H' ? 'long' : 'short'}`, sits: 'flat',
    solids: [{ from: 0, to: high, box: [s.wide, long] }],
    cuts: [{ from: s.all - s.rail[1] - 0.2, to: high + 1, box: [s.rail[0] + 0.4, long + 2], at: [0, 0] }, ...at.map((p): Cut => ({ from: -1, to: s.deep, round: s.thread, at: p }))],
    screws: { size: s.screw, at, into: 'part' },
    note: `at is on its face with the four threads, ${s.deep} deep, on which a table is screwed: use short screws; its rail runs along y and the foot of the rail is ${s.all} from that face`,
    source: HIWIN, guessed: 'the room between it and its rail',
  };
};
// Which carriage, how long it is, and how far apart its threads are along the rail.
const CARRIAGES = [[7, 'C', 22.5, 8], [7, 'H', 30.8, 13], [9, 'C', 28.9, 10], [9, 'H', 39.9, 16], [12, 'C', 34.7, 15], [12, 'H', 45.4, 20], [15, 'C', 42.1, 20], [15, 'H', 58.8, 25]] as const;

const profile = (long: number): LibraryPart => ({
  label: `Aluminium profile 20 x 20, slot 6, ${long} mm`, group: 'Hardware', words: '2020 aluminum extrusion T-slot tslot V-slot beam frame bar 3D printer', sits: 'flat',
  solids: [{ from: 0, to: long, box: [20, 20], corner: 1.5 }],
  cuts: [
    { from: -1, to: long + 1, round: 5, at: [0, 0] },
    ...[-1, 1].flatMap((k): Cut[] => [
      { from: -1, to: long + 1, box: [6.2, 6.2], at: [0, k * 7] }, { from: -1, to: long + 1, box: [6.2, 6.2], at: [k * 7, 0] },
      { from: -1, to: long + 1, box: [11, 2.4], at: [0, k * 6.95] }, { from: -1, to: long + 1, box: [2.4, 11], at: [k * 6.95, 0] },
    ]),
  ],
  note: 'it stands on its end and runs along z; it is sawn to any length; screws M5 or smaller go into nuts that slide in its slots, 6.2 wide and 6.1 deep, and the hole of 5 in its end takes a thread M6; other makers have a slot a little narrower or a hole of 4.2',
  source: 'https://fabacademy.org/2021/labs/agrilab/students/antonio-anaya/files/week10/profile_alum_2020_datasheet.pdf', guessed: 'how thick the lips of its slots are and how wide a slot is inside, measured off its drawing; inside, its slots are drawn with square corners',
});

const wideProfile = (long: number): LibraryPart => ({
  label: `Aluminium profile 20 x 40, slot 6, ${long} mm`, group: 'Hardware', words: '2040 aluminum extrusion T-slot tslot beam frame bar 3D printer', sits: 'flat',
  solids: [{ from: 0, to: long, box: [20, 40], corner: 1.5 }],
  cuts: [-1, 1].flatMap((k): Cut[] => [
    { from: -1, to: long + 1, round: 5.5, at: [0, k * 10] },
    { from: -1, to: long + 1, box: [6, 5.6], at: [0, k * 17.3] }, { from: -1, to: long + 1, box: [11, 2.4], at: [0, k * 16.95] },
    ...[-1, 1].flatMap((m): Cut[] => [{ from: -1, to: long + 1, box: [5.6, 6], at: [m * 7.3, k * 10] }, { from: -1, to: long + 1, box: [2.4, 11], at: [m * 6.95, k * 10] }]),
  ]),
  note: 'it stands on its end and runs along z; it is sawn to any length; screws M5 or smaller go into nuts that slide in its six slots, 6 wide and 5.5 deep, and the two holes of 5.5 in its end, at (0, 10) and (0, -10), take a thread M6; its hollow middle is drawn solid',
  source: 'https://assets.rs-online.com/v1701177641/Datasheets/16916c1b7f569b466633433d9e9401c1.pdf', guessed: 'how thick the lips of its slots are and how wide a slot is inside, taken as on the profile of 20 x 20; how deep a slot is comes from https://www.motedis.es/en/Profile-20x40-B-Typ-Slot-6',
});

const thickProfile = (long: number): LibraryPart => ({
  label: `Aluminium profile 30 x 30, slot 8, ${long} mm`, group: 'Hardware', words: '3030 aluminum extrusion T-slot tslot beam frame bar machine', sits: 'flat',
  solids: [{ from: 0, to: long, box: [30, 30], corner: 2 }],
  cuts: [
    { from: -1, to: long + 1, round: 7.3, at: [0, 0] },
    ...[-1, 1].flatMap((k): Cut[] => [
      { from: -1, to: long + 1, box: [8, 10], at: [0, k * 11] }, { from: -1, to: long + 1, box: [10, 8], at: [k * 11, 0] },
      { from: -1, to: long + 1, box: [16.5, 2.9], at: [0, k * 11.35] }, { from: -1, to: long + 1, box: [2.9, 16.5], at: [k * 11.35, 0] },
    ]),
    ...corners(11.6, 11.6).map((at): Cut => ({ from: -1, to: long + 1, box: [4.2, 4.2], at })),
  ],
  note: 'it stands on its end and runs along z; it is sawn to any length; screws M8 or smaller go into nuts that slide in its slots, 8 wide and 9 deep, and the hole of 7.3 in its end takes a thread M8; there is also a profile of 30 x 30 with a slot of 6: its nuts do not fit this one',
  source: 'https://www.aluxprofile.com/aluminium-slot-profile-3030/a3661', guessed: 'how thick the lips of its slots are, how wide a slot is inside and the four hollows at its corners, measured off its drawing; the slanted bottom of a slot is drawn solid beside the opening',
});

const socket = (label: string, words: string, deep: number, more: LibraryPart['solids'], note: string, source: string): LibraryPart => ({
  label, group: 'Connectors', words: `USB C type-c port charging power data extension feedthrough round 22 mm ${words}`, sits: 'into',
  solids: [{ from: 0, to: 1.8, round: 28, top: 22 }, { from: -14, to: 0.1, round: 22 }, { from: -deep, to: -13.9, round: 20.8 }, ...more],
  cuts: [{ from: 0.8, to: 3, box: [9, 3.2], corner: 1.5, at: [0, 0] }],
  openings: [{ round: 22.4 }], panel: 10,
  note: `a ring nut on its thread M22 x 1 holds it from behind: keep about 30 across free there; ${note}`, source, guessed: 'how wide its nut is, and how wide it is behind its thread; the slot for the plug is only a mark',
});

export const RAILS: PartTable = {
  ...Object.fromEntries(([7, 9, 12, 15] as const).flatMap((s) => SERIES[s].lengths.map((l) => [`linear-rail-mgn${s}-${l}mm`, rail(s, l)]))),
  ...Object.fromEntries(CARRIAGES.map(([s, k, l, y]) => [`linear-carriage-mgn${s}${k.toLowerCase()}`, carriage(s, k, l, y)])),
  ...Object.fromEntries([100, 200, 300, 400, 500].map((l) => [`profile-2020-${l}mm`, profile(l)])),
  ...Object.fromEntries([100, 200, 300, 400, 500].map((l) => [`profile-2040-${l}mm`, wideProfile(l)])),
  ...Object.fromEntries([100, 200, 300, 400, 500].map((l) => [`profile-3030-${l}mm`, thickProfile(l)])),
  'usb-c-panel-socket': socket('USB-C socket for a panel, USB-C behind (TRU Components 2383580)', 'coupler female', 24.2, [{ from: -25.2, to: -24.1, box: [11, 5] }], 'a cable plugs in behind it: leave 40 more there', 'https://static.rapidonline.com/pdf/24-0972_v1.pdf'),
  'usb-c-panel-cable': socket('USB-C socket for a panel, with a cable (TRU Components 2383586)', 'lead male plug', 29.2, [], 'its cable of 1 m leaves behind it: leave 20 more there to bend it', 'https://asset.conrad.com/media10/add/160267/c1/-/en/002383586DS01/podatkovna-tablica-2383586-zenski-ugradbeni-usb-34-debljina-ploce-1-10-mm-tc-9534344-tru-components-sadrzaj-1-st.pdf'),
};
