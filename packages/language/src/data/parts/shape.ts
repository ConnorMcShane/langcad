// What an entry of the parts library is, and helpers to write one. Sizes in millimetres (ADR-032).
//
// Every entry names the page or the drawing its sizes were read from. `guessed` says what was not in there. A part without a source
// that gives its fixing is left out. These are for fit: the look is plain, and nothing here is about circuits.
//
// Each part has its own axes: z = 0 is where it sits, and it looks towards +z, x to the right and y up as you look at it.

export type XY = readonly [number, number];

/** A box or a hexagon in x and y. `lying`: a cylinder that fits in the box, with its middle line along x or y. `hex`: a corner lies on the x axis. */
export type Block = { readonly box: XY; readonly corner?: number; readonly lying?: 'x' | 'y'; readonly hex?: true };
/** Round about its own z. `top` is how wide its upper end is, when that differs. */
export type Round = { readonly round: number; readonly top?: number };
/** A piece of a bought part, along its own z. `dome` rounds the upper end off. */
export type Lump = { readonly from: number; readonly to: number; readonly at?: XY } & (Block | (Round & { readonly dome?: true }));
export type Cut = { readonly from: number; readonly to: number; readonly at: XY } & (Block | Round);
export type Opening = { readonly at?: XY } & ({ readonly box: XY } | { readonly round: number });

/** A socket at an edge of a board: which edge, how far along it from the middle, how wide, and how high it stands above the board. */
export interface Port {
  readonly name: string;
  readonly edge: 'left' | 'right' | 'front' | 'back';
  readonly at: number;
  readonly wide: number;
  readonly high: number;
}

/** The groups, in the order in which they are listed. */
export const PART_GROUPS = ['Controls', 'Screens', 'Lights', 'Boards', 'Add-on boards', 'Sensors', 'Motor drivers', 'Power', 'Connectors', 'Sound', 'Cooling', 'Motion', 'Hardware'] as const;
export type PartGroup = (typeof PART_GROUPS)[number];

export interface LibraryPart {
  readonly label: string;
  readonly group: PartGroup;
  /** Other words people use for it. */
  readonly words: string;
  /**
   * `behind`: it sits against the back of a panel and looks out through it. `into`: it goes into the panel from the front and rests on it.
   * `on`: a board that lies on posts. `flat`: it lies or stands on a face as it is, such as a battery, a bracket or a knob.
   */
  readonly sits: 'behind' | 'into' | 'on' | 'flat';
  readonly solids: readonly Lump[];
  /** Taken out of the solids. */
  readonly cuts?: readonly Cut[];
  /** Its screws, and the places of their holes. `into: 'part'` means that the thread is in the part itself. */
  readonly screws?: { readonly size: string; readonly at: readonly XY[]; readonly into?: 'part'; readonly back?: true };
  /** What to cut in the panel, with a little room. */
  readonly openings?: readonly Opening[];
  /** The thickest panel it can be used with. */
  readonly panel?: number;
  /** A shaft that takes a knob: how wide, how far it stands out, how deep its flat is, which is on its +y side near the end. */
  readonly shaft?: { readonly across: number; readonly high: number; readonly flat: number };
  /** A hole along its middle line that takes a shaft, open at z = 0: how wide, how deep, and how far its flat is from its other side. */
  readonly bore?: { readonly across: number; readonly deep: number; readonly flat?: number };
  readonly ports?: readonly Port[];
  /** What else to know, in a few words. */
  readonly note?: string;
  readonly source: string;
  readonly guessed?: string;
}

export type PartTable = Readonly<Record<string, LibraryPart>>;

/** Four places round the middle. */
export const corners = (x: number, y: number): XY[] => [[-x, -y], [x, -y], [x, y], [-x, y]];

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

/** A board on posts, with its screw holes and its sockets. */
export function board(size: XY, thick: number, corner: number, screws: { readonly size: string; readonly across: number; readonly at: readonly XY[] }, ports: readonly (Port & { readonly deep: number; readonly out: number })[], more: readonly Lump[] = []): Pick<LibraryPart, 'sits' | 'solids' | 'cuts' | 'screws' | 'ports'> {
  return {
    sits: 'on',
    solids: [{ from: 0, to: thick, box: size, corner }, ...sockets(size, thick, ports), ...more],
    cuts: screws.at.map((at) => ({ from: -1, to: thick + 1, round: screws.across, at })),
    screws: { size: screws.size, at: screws.at },
    ports: ports.map(({ name, edge, at, wide, high }) => ({ name, edge, at, wide, high })),
  };
}

/** How wide a piece is along x (0) or y (1). */
export const spanOf = (l: Block | Round, k: 0 | 1): number => ('round' in l ? Math.max(l.round, l.top ?? 0) : l.box[k]);
/** The least and the largest x, y and z of a part. */
export function reachOf(p: Pick<LibraryPart, 'solids'>): { readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number] } {
  const side = (k: 0 | 1, s: -1 | 1): number => s * Math.max(...p.solids.map((x) => s * (x.at?.[k] ?? 0) + spanOf(x, k) / 2));
  return { min: [side(0, -1), side(1, -1), Math.min(...p.solids.map((s) => s.from))], max: [side(0, 1), side(1, 1), Math.max(...p.solids.map((s) => s.to))] };
}
