import type { ReactElement, SVGProps } from 'react';

export type IconName =
  | 'play'
  | 'pause'
  | 'code'
  | 'chart'
  | 'search'
  | 'move'
  | 'rotate'
  | 'scale'
  | 'thicken'
  | 'draft'
  | 'rib'
  | 'surface'
  | 'hole'
  | 'pattern'
  | 'boolean'
  | 'sweep'
  | 'loft'
  | 'helix'
  | 'split'
  | 'thread'
  | 'standardPart'
  | 'save-part'
  | 'place'
  | 'cable'
  | 'text'
  | 'joint'
  | 'gears'
  | 'delete-part'
  | 'mirror'
  | 'measure'
  | 'printcheck'
  | 'export'
  | 'steps'
  | 'drawing'
  | 'face'
  | 'edge'
  | 'vertex'
  | 'section'
  | 'flip'
  | 'panel-left'
  | 'panel-right'
  | 'own-window'
  | 'pin'
  | 'sun'
  | 'moon'
  | 'fit'
  | 'persp'
  | 'ortho'
  | 'help'
  | 'book'
  | 'close'
  | 'chevron-right'
  | 'chevron-down'
  | 'origin'
  | 'plane'
  | 'sketch'
  | 'body'
  | 'history'
  | 'component'
  | 'sparkle'
  | 'sliders'
  | 'target'
  | 'undo'
  | 'redo'
  | 'extrude'
  | 'revolve'
  | 'fillet'
  | 'chamfer'
  | 'shell'
  | 'eye'
  | 'eye-off'
  | 'pencil'
  | 'trash'
  | 'plus'
  | 'warning'
  | 'ban'
  | 'rollback'
  | 'grip'
  | 'check'
  | 'more'
  | 'filter'
  | 'import'
  | 'rename'
  | 'lock';

/** What a tool adds or changes is drawn in the accent colour, so tools that act on the same block read apart. */
const ACCENT = { stroke: 'var(--accent)' } as const;

const PATHS: Record<IconName, ReactElement> = {
  // Extrude: a flat profile pulled up. In every tool icon the accent colour marks what the tool adds or changes.
  extrude: (
    <>
      <path d="M1.8 11.2 8 8.4l6.2 2.8L8 14z" fill="currentColor" fillOpacity="0.16" />
      <path d="M8 10.6V2M5.3 4.6 8 1.9l2.7 2.7" style={ACCENT} />
    </>
  ),
  revolve: (
    <>
      <path d="M8 1.5v13" strokeDasharray="2 1.6" />
      <path d="M11.4 5.2c1.7.5 2.8 1.5 2.8 2.7 0 1.8-2.8 3.2-6.2 3.2S1.8 9.7 1.8 7.9c0-1.5 1.7-2.7 4-3.1" style={ACCENT} />
      <path d="M4 3.2 6.1 4.7 4.7 6.9" style={ACCENT} />
    </>
  ),
  // Fillet and chamfer are the same block corner, seen flat: a rounded corner for a fillet, a straight cut for a
  // chamfer. The treated edge is drawn in the accent colour, so the two read apart at 14 px.
  fillet: (
    <>
      <path d="M2.5 13.5v-6.5a5.5 5.5 0 0 1 5.5-5.5h5.5v12z" fill="currentColor" fillOpacity="0.16" />
      <path d="M2.5 13.5v-6.5a5.5 5.5 0 0 1 5.5-5.5h5.5v12z" />
      <path d="M2.5 7a5.5 5.5 0 0 1 5.5-5.5" strokeWidth={2.4} style={{ stroke: 'var(--accent)' }} />
    </>
  ),
  chamfer: (
    <>
      <path d="M2.5 13.5v-6.5l6-6h5.5v12z" fill="currentColor" fillOpacity="0.16" />
      <path d="M2.5 13.5v-6.5l6-6h5.5v12z" />
      <path d="M2.5 7l6-6" strokeWidth={2.4} style={{ stroke: 'var(--accent)' }} />
    </>
  ),
  shell: (
    <>
      <path d="M1.8 5.2 8 2.3l6.2 2.9v5.6L8 13.7l-6.2-2.9z" />
      <path d="M1.8 5.2 8 8.1l6.2-2.9M8 8.1v5.6" />
      <path d="M4.7 5.2 8 3.7l3.3 1.5L8 6.7z" fill="var(--accent)" fillOpacity="0.3" style={ACCENT} />
    </>
  ),
  // A hole: the face of a block with a round hole in it, and the axis of the hole dashed through the middle.
  hole: (
    <>
      <path d="M1.8 6.8 8 3.6l6.2 3.2L8 10z" />
      <path d="M1.8 6.8v3L8 13l6.2-3.2v-3" />
      <ellipse cx="8" cy="6.8" rx="2.7" ry="1.35" fill="var(--accent)" fillOpacity="0.3" style={ACCENT} />
    </>
  ),
  // A combine: two overlapping bodies (join, subtract and intersect are chosen in the dialog).
  boolean: (
    <>
      <circle cx="5.8" cy="8" r="4.2" />
      <circle cx="10.2" cy="8" r="4.2" />
      <path d="M8 4.42a4.2 4.2 0 0 1 0 7.16 4.2 4.2 0 0 1 0-7.16z" fill="var(--accent)" fillOpacity="0.35" style={ACCENT} />
    </>
  ),
  // A sweep: a profile at one end, carried along a curved path.
  sweep: (
    <>
      <rect x="1.5" y="9.8" width="4" height="4" rx="0.5" fill="currentColor" fillOpacity="0.16" />
      <path d="M5.5 11.8C10 11.8 6.5 4.2 13 4.2M11 2l2.4 2.2L11 6.4" style={ACCENT} />
    </>
  ),
  // A loft: two sections, joined by lines that run between them.
  loft: (
    <>
      <path d="M1.8 12.8h12.4" style={ACCENT} />
      <path d="M5.3 3.2h5.4" style={ACCENT} />
      <path d="M1.8 12.8C4.4 10 4.8 6.5 5.3 3.2M14.2 12.8c-2.6-2.8-3-6.3-3.5-9.6" />
    </>
  ),
  // A helix: a coil seen from the side, with its turns.
  helix: (
    <>
      <path d="M2 4 Q5 1.5 8 4 T14 4" />
      <path d="M2 8 Q5 5.5 8 8 T14 8" />
      <path d="M2 12 Q5 9.5 8 12 T14 12" />
    </>
  ),
  // A split: one body with a dashed cut across it.
  split: (
    <>
      <path d="M6 3H2.5v10H6M10 3h3.5v10H10" />
      <path d="M8 1.5v13" strokeDasharray="2 1.6" style={ACCENT} />
    </>
  ),
  // A thread: a rod with a helix of slanted strokes across it.
  thread: (
    <>
      <rect x="4" y="1.5" width="8" height="13" rx="0.6" />
      <path d="M4 4.5 L12 6.5 M4 7.5 L12 9.5 M4 10.5 L12 12.5" />
    </>
  ),
  // A bought part: a hex nut beside a screw, in the accent colour because it is what the tool adds.
  standardPart: (
    <>
      <path d="M2 3.2h5v3H2zM3.4 6.2h2.2v8H3.4z" style={ACCENT} />
      <path d="M11.4 8.2l2.8 1.6v3.2l-2.8 1.6-2.8-1.6V9.8z" />
      <circle cx="11.4" cy="11.4" r="1.2" />
    </>
  ),
  // Text: a letter that stands on a face.
  text: (
    <>
      <path d="M1.5 14h13" />
      <path d="M3.6 11.4L8 1.8l4.4 9.6M5.2 8h5.6" style={ACCENT} />
    </>
  ),
  // A cable: a wire that swings from one socket to another.
  cable: (
    <>
      <path d="M1.5 2h3.6v4H1.5zM10.9 10h3.6v4h-3.6z" />
      <path d="M5.1 4h2.2c3.6 0-2 8 1.6 8h2" style={ACCENT} />
    </>
  ),
  // Save to library: a part that goes onto a shelf.
  'save-part': (
    <>
      <path d="M1.5 14h13M2.5 14V9.8M13.5 14V9.8" />
      <path d="M5 11.5h6v2.5H5z" />
      <path d="M8 1.5v6.8M5.4 5.8L8 8.4l2.6-2.6" style={ACCENT} />
    </>
  ),
  // A joint: an arm that turns about a pin.
  joint: (
    <>
      <circle cx="4.5" cy="11.5" r="2.5" />
      <path d="M6.3 9.7L12.5 3.5" />
      <path d="M8.5 13.5a6 6 0 0 0 3.6-5M10.6 9.6l1.5-1.3 1.2 1.6" style={ACCENT} />
    </>
  ),
  // Gears: a large wheel and a small one that it drives.
  gears: (
    <>
      <circle cx="5.8" cy="9.6" r="3" />
      <path d="M5.8 5v1.6M5.8 12.6v1.6M1.2 9.6h1.6M8.8 9.6h1.6M2.6 6.4l1.1 1.1M7.9 11.7L9 12.8M2.6 12.8l1.1-1.1" />
      <path d="M12 2.9a2 2 0 1 1-.01 0M12 1.4v1.5M12 6.9v1.5M8.5 4.9H10M14 4.9h1.5" style={ACCENT} />
    </>
  ),
  // Fit parts together: a peg going into the socket of another part.
  place: (
    <>
      <path d="M5.5 1.5h5v5h-5zM8 6.5v3M6.6 8.2L8 9.6l1.4-1.4" style={ACCENT} />
      <path d="M2 8.5h2.5v3h7v-3H14v6H2z" />
    </>
  ),
  // Delete part: a body with a minus sign.
  'delete-part': (
    <>
      <rect x="2" y="3" width="12" height="10" rx="0.8" />
      <line x1="5" y1="8" x2="11" y2="8" />
    </>
  ),
  // A pattern: one shape, repeated along a line.
  pattern: (
    <>
      <rect x="2" y="9" width="5" height="5" rx="0.6" fill="var(--accent)" fillOpacity="0.3" style={ACCENT} />
      <rect x="9" y="9" width="5" height="5" rx="0.6" />
      <rect x="2" y="2" width="5" height="5" rx="0.6" />
      <rect x="9" y="2" width="5" height="5" rx="0.6" />
    </>
  ),
  // A mirror: a shape on one side of a dashed plane, and its reflection on the other.
  // Measure: a ruler with its ticks (P5-03).
  measure: (
    <>
      <path d="M1.5 8h13v4.5h-13z" />
      <path d="M4.7 8v2M8 8v2.6M11.3 8v2" />
      <path d="M1.5 4.5h13M3.3 2.7 1.5 4.5l1.8 1.8M12.7 2.7l1.8 1.8-1.8 1.8" style={ACCENT} />
    </>
  ),
  // Move: four arrows from a centre. Rotate: a turning arrow about a centre. Scale: a small and a large square.
  move: (
    <>
      <path d="M8 2.2v11.6M2.2 8h11.6" />
      <path d="M6 4.2 8 2.2l2 2M6 11.8l2 2 2-2M4.2 6 2.2 8l2 2M11.8 6l2 2-2 2" />
    </>
  ),
  rotate: (
    <>
      <path d="M13.2 8.6a5.3 5.3 0 1 1-1.6-4.1" />
      <path d="M13.4 2.4v2.8h-2.8" />
    </>
  ),
  scale: (
    <>
      <rect x="2" y="8.5" width="5.5" height="5.5" rx="0.6" fill="currentColor" fillOpacity="0.16" />
      <path d="M2 5.5V2h12v12h-3.5" strokeDasharray="1.8 1.5" />
      <path d="M8.5 7.5 11.7 4.3M9 4.3h2.7V7" style={ACCENT} />
    </>
  ),
  // Thicken: a solid outline with its offset wall dashed outside. Draft: a tapered wall on a base. Rib: a thin plate on a base.
  // Surface: a sheet with two wavy edges.
  thicken: (
    <>
      <path d="M2 12.5c3-4 9-4 12 0" />
      <path d="M2 7.5c3-4 9-4 12 0" style={ACCENT} />
      <path d="M2 7.5v5M14 7.5v5" />
    </>
  ),
  draft: (
    <>
      <path d="M1.8 13.2h12.4" />
      <path d="M4 13.2V2.8h6" strokeDasharray="1.8 1.5" />
      <path d="M4 13.2 6.6 2.8h3.6l2.6 10.4" />
      <path d="M4 13.2 6.6 2.8" style={ACCENT} />
    </>
  ),
  rib: (
    <>
      <path d="M2.2 2v11.8H14" />
      <path d="M2.2 5.5 10.5 13.8H2.2z" fill="var(--accent)" fillOpacity="0.3" style={ACCENT} />
    </>
  ),
  surface: (
    <>
      <path d="M2 4.6c2 1.6 4 1.6 6 0s4-1.6 6 0" />
      <path d="M2 11.4c2 1.6 4 1.6 6 0s4-1.6 6 0" />
      <path d="M2 4.6v6.8M14 4.6v6.8" />
    </>
  ),
  // Check for 3D printing: a nozzle over the layers of a part on the bed (P7-05).
  printcheck: (
    <>
      <path d="M5.3 1.5h5.4v3L8 7.2 5.3 4.5z" />
      <path d="M1.5 14.5h13" />
      <path d="M4 12.2h8M5 9.8h6" style={ACCENT} />
    </>
  ),
  drawing: (
    <>
      <path d="M2 1.5h12v13H2z" />
      <path d="M4.5 4.5h7v4h-7z" />
      <path d="M4.5 11.5h7M4.5 10.3v2.4M11.5 10.3v2.4" style={ACCENT} />
    </>
  ),
  mirror: (
    <>
      <path d="M8 1.5v13" strokeDasharray="2 1.6" style={ACCENT} />
      <path d="M6 4v8.2H1.5z" fill="currentColor" fillOpacity="0.16" />
      <path d="M10 4v8.2h4.5z" />
    </>
  ),
  eye: (
    <>
      <path d="M1.8 8s2.3-4 6.2-4 6.2 4 6.2 4-2.3 4-6.2 4-6.2-4-6.2-4z" />
      <circle cx="8" cy="8" r="1.8" />
    </>
  ),
  'eye-off': (
    <>
      <path d="M2.5 2.5 13.5 13.5" />
      <path d="M6.2 4.3A6.4 6.4 0 0 1 8 4c3.9 0 6.2 4 6.2 4a10.5 10.5 0 0 1-1.7 2.2M9.8 11.7A6 6 0 0 1 8 12c-3.9 0-6.2-4-6.2-4a10.6 10.6 0 0 1 2.4-2.9" />
    </>
  ),
  pencil: <path d="M10.5 2.8l2.7 2.7L6 12.7l-3.3.6.6-3.3z" />,
  trash: (
    <>
      <path d="M2.8 4.2h10.4M6.3 4.2V2.8h3.4v1.4M4.2 4.2l.7 9h6.2l.7-9" />
    </>
  ),
  plus: <path d="M8 3v10M3 8h10" />,
  warning: (
    <>
      <path d="M8 2.2 14.2 13H1.8z" />
      <path d="M8 6.5v3M8 11.2v.1" />
    </>
  ),
  ban: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M4 4l8 8" />
    </>
  ),
  rollback: <path d="M2 8h12M5 5l-3 3 3 3" />,
  check: <path d="M3 8.5 6.5 12 13 4.5" />,
  filter: <path d="M2.5 3h11L9.5 8.5V13l-3 1.5V8.5z" />,
  import: (
    <>
      <path d="M2.2 10v3.8h11.6V10" />
      <path d="M8 1.8v8.2M5.2 7.3 8 10.1l2.8-2.8" style={ACCENT} />
    </>
  ),
  steps: (
    <>
      <path d="M2 13.8h12v-3.6h-4V6.6H6V10.2H2z" />
      <path d="M8 1.4v3M6.7 3.2 8 4.5l1.3-1.3" style={ACCENT} />
    </>
  ),
  export: (
    <>
      <path d="M2.2 10v3.8h11.6V10" />
      <path d="M8 10.2V2M5.2 4.7 8 1.9l2.8 2.8" style={ACCENT} />
    </>
  ),
  rename: <path d="M6 2.5h4M6 13.5h4M8 2.5v11" />,
  lock: (
    <>
      <rect x="3.2" y="7" width="9.6" height="6.8" rx="1.2" />
      <path d="M5.4 7V5a2.6 2.6 0 0 1 5.2 0v2" />
    </>
  ),
  search: (
    <>
      <circle cx="7" cy="7" r="4.2" />
      <path d="M10.3 10.3 13.5 13.5" />
    </>
  ),
  more: (
    <>
      <circle cx="3.5" cy="8" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="8" cy="8" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="12.5" cy="8" r="0.9" fill="currentColor" stroke="none" />
    </>
  ),
  grip: (
    <>
      <circle cx="6" cy="4.5" r="0.6" fill="currentColor" />
      <circle cx="10" cy="4.5" r="0.6" fill="currentColor" />
      <circle cx="6" cy="8" r="0.6" fill="currentColor" />
      <circle cx="10" cy="8" r="0.6" fill="currentColor" />
      <circle cx="6" cy="11.5" r="0.6" fill="currentColor" />
      <circle cx="10" cy="11.5" r="0.6" fill="currentColor" />
    </>
  ),
  face: (
    <>
      <path d="M2.5 5.5 8 2.5l5.5 3v5L8 13.5l-5.5-3z" strokeOpacity="0.5" />
      <path d="M2.5 5.5 8 8.5v5l-5.5-3z" fill="currentColor" fillOpacity="0.7" />
      <path d="M8 8.5 13.5 5.5" strokeOpacity="0.5" />
    </>
  ),
  edge: (
    <>
      <path d="M4 11.5 12 4.5" />
      <rect x="2" y="10" width="3.2" height="3.2" rx="0.6" />
      <rect x="10.8" y="2.8" width="3.2" height="3.2" rx="0.6" />
    </>
  ),
  vertex: (
    <>
      <circle cx="8" cy="8" r="4.6" strokeOpacity="0.5" />
      <circle cx="8" cy="8" r="2" fill="currentColor" stroke="none" />
    </>
  ),
  play: <path d="M5 3.2v9.6L12.6 8z" />,
  pause: <path d="M5.5 3.5v9M10.5 3.5v9" />,
  section: (
    <>
      <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" />
      <path d="M2.5 8h11" strokeDasharray="2 1.6" />
    </>
  ),
  flip: (
    <>
      <path d="M2.5 5.5h8.5M9 3l2.5 2.5L9 8" />
      <path d="M13.5 10.5H5M7 8l-2.5 2.5L7 13" />
    </>
  ),
  'panel-left': (
    <>
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="M6 2.5v11" />
    </>
  ),
  'panel-right': (
    <>
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="M10 2.5v11" />
    </>
  ),
  pin: (
    <>
      <path d="M5.5 2.5h5M6.3 2.5v4L4 9h8L9.7 6.5v-4" />
      <path d="M8 9v4.5" />
    </>
  ),
  // A panel that goes out into a window of its own.
  'own-window': (
    <>
      <path d="M7 3H2.5v10.5H13V9" />
      <path d="M9.5 2.5h4v4M13.2 2.8L7.5 8.5" style={ACCENT} />
    </>
  ),
  sun: (
    <>
      <circle cx="8" cy="8" r="2.8" />
      <path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" />
    </>
  ),
  moon: <path d="M13.2 9.6A5.6 5.6 0 0 1 6.4 2.8a5.6 5.6 0 1 0 6.8 6.8z" />,
  fit: <path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" />,
  persp: (
    <>
      <path d="M1.8 6.5h7.7v7.7H1.8z" />
      <path d="M10 2h4.2v4.2H10z" strokeOpacity="0.6" />
      <path d="M1.8 6.5 10 2M9.5 14.2l4.7-8" strokeOpacity="0.6" />
    </>
  ),
  ortho: (
    <>
      <rect x="3" y="3" width="10" height="10" rx="0.5" />
      <path d="M3 3l10 10M13 3 3 13" strokeOpacity="0.45" />
    </>
  ),
  book: (
    <>
      <path d="M2.5 3.3c1.7-.7 3.4-.6 5.5.8 2.1-1.4 3.8-1.5 5.5-.8v9.4c-1.7-.7-3.4-.6-5.5.8-2.1-1.4-3.8-1.5-5.5-.8z" />
      <path d="M8 4.1v9.2" />
    </>
  ),
  help: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M6.2 6.3a1.9 1.9 0 1 1 2.6 1.7c-.5.3-.8.6-.8 1.2v.3M8 11.6v.1" />
    </>
  ),
  code: <path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5M9.2 3l-2.4 10" />,
  chart: <path d="M2.5 13.5h11M4.5 11V7.5M8 11V3M11.5 11V5.5" />,
  close: <path d="M4 4l8 8M12 4l-8 8" />,
  'chevron-right': <path d="M6 3.5 10.5 8 6 12.5" />,
  'chevron-down': <path d="M3.5 6 8 10.5 12.5 6" />,
  origin: (
    <>
      <circle cx="8" cy="8" r="2" />
      <path d="M8 1.5v3M8 11.5v3M1.5 8h3M11.5 8h3" />
    </>
  ),
  plane: (
    <>
      <path d="M1.5 11.5 5 4.5h9.5L11 11.5z" fill="currentColor" fillOpacity="0.16" />
    </>
  ),
  sketch: (
    <>
      <path d="M2.5 12.5 11 4l2 2-8.5 8.5H2.5z" />
      <path d="M9.5 5.5l2 2" />
    </>
  ),
  body: (
    <>
      <path d="M2.5 5.5 8 2.5l5.5 3v5L8 13.5l-5.5-3z" />
      <path d="M8 8.5v5M2.5 5.5 8 8.5l5.5-3" />
    </>
  ),
  history: (
    <>
      <path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9L2.5 6" />
      <path d="M2.5 2.5V6h3.5M8 5v3.2l2 1.3" />
    </>
  ),
  component: (
    <>
      <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="0.6" />
      <rect x="9" y="2.5" width="4.5" height="4.5" rx="0.6" />
      <rect x="5.75" y="9" width="4.5" height="4.5" rx="0.6" />
    </>
  ),
  sparkle: (
    <>
      <path d="M8 2v3.2M8 10.8V14M2 8h3.2M10.8 8H14" />
      <path d="M4.2 4.2l1.4 1.4M10.4 10.4l1.4 1.4M4.2 11.8l1.4-1.4M10.4 5.6l1.4-1.4" strokeOpacity="0.5" />
    </>
  ),
  sliders: (
    <>
      <path d="M2.5 4.5h11M2.5 11.5h11" />
      <circle cx="6" cy="4.5" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="10.5" cy="11.5" r="1.6" fill="currentColor" stroke="none" />
    </>
  ),
  target: (
    <>
      <circle cx="8" cy="8" r="4.5" />
      <path d="M8 1.5v3M8 11.5v3M1.5 8h3M11.5 8h3" />
    </>
  ),
  undo: <path d="M5.5 4 2.5 7l3 3M2.5 7h7.5a3.5 3.5 0 0 1 0 7H7" />,
  redo: <path d="M10.5 4l3 3-3 3M13.5 7H6a3.5 3.5 0 0 0 0 7h3" />,
};

export interface IconProps extends SVGProps<SVGSVGElement> {
  name: IconName;
  size?: number;
}

/** Stroke icons on a 16px grid. They inherit colour from currentColor. */
export function Icon({ name, size = 16, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.35}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {PATHS[name]}
    </svg>
  );
}
