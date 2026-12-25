// A small board written down in inches, as the makers of such boards draw them.
import type { LibraryPart, Lump, PartGroup, Port, XY } from './shape';

const IN = 25.4;
export const mm = (x: number): number => Number((x * IN).toFixed(2));
/** How wide something is round its middle: each half is rounded, so that both sides are. */
export const span = (x: number): number => Number((2 * mm(x / 2)).toFixed(2));
export const sizes = ([x, y]: XY): XY => [span(x), span(y)];
export const at = ([x, y]: XY): XY => [mm(x), mm(y)];
/** Four holes, or the two along the back, from the middle of the board. */
export const four = (x: number, y: number): XY[] => [[-x / 2, -y / 2], [x / 2, -y / 2], [x / 2, y / 2], [-x / 2, y / 2]];
export const back = (x: number, y: number): XY[] => [[-x / 2, y], [x / 2, y]];

const THICK = 1.6;
const QT = 'the thickness of the board (1.6) and the size of its two small sockets';

export interface Small {
  readonly label: string;
  readonly group: PartGroup;
  readonly words: string;
  /** In inches. */
  readonly size: XY;
  readonly holes: readonly XY[];
  /** How high it is with everything on it, in mm. Without it: as high as its small sockets, 4.6. */
  readonly high?: number;
  /** The guide whose drawing gives the outline and the holes. */
  readonly guide: string;
  /** Whether it has the two small sockets for a cable, STEMMA QT, left and right. */
  readonly qt?: false;
  /** Higher pieces, in mm. */
  readonly more?: readonly Lump[];
  readonly ports?: readonly Port[];
  readonly note?: string;
  readonly guessed?: string;
}

export function small(s: Small): LibraryPart {
  const [w, h] = sizes(s.size);
  const holes = s.holes.map(at);
  const high = s.high ?? 4.6;
  const qt = s.qt !== false;
  const sockets: Port[] = qt ? (['left', 'right'] as const).map((edge) => ({ name: 'STEMMA QT', edge, at: 0, wide: 6, high: 3 })) : [];
  return {
    label: s.label,
    group: s.group,
    words: `Adafruit breakout module ${qt ? 'STEMMA QT Qwiic I2C ' : ''}${s.words}`,
    sits: 'on',
    solids: [
      { from: 0, to: THICK, box: [w, h], corner: 2.5 },
      { from: THICK - 0.1, to: s.more || qt ? THICK + 1.2 : high, box: [w * 0.45, h * 0.4] },
      ...(qt ? ([-1, 1] as const).map((k): Lump => ({ from: THICK - 0.1, to: THICK + 3, box: [4.5, 6], at: [k * (w / 2 - 2.25), 0] })) : []),
      ...(s.more ?? []),
    ],
    cuts: holes.map((p) => ({ from: -1, to: THICK + 1, round: 2.54, at: p })),
    ...(holes.length > 0 && { screws: { size: 'M2.5', at: holes } }),
    ...((qt || s.ports) && { ports: [...sockets, ...(s.ports ?? [])] }),
    note: [s.note, 'boards of other makers with the same chip have other holes'].filter((x) => x).join('; '),
    source: `https://learn.adafruit.com/${s.guide}`,
    guessed: [s.guessed, qt ? QT : 'the thickness of the board (1.6)', 'the size of the small pieces on it'].filter((x) => x).join(', '),
  };
}
