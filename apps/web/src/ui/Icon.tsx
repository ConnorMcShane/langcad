import type { ReactElement, SVGProps } from 'react';

export type IconName =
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
  | 'delete-part'
  | 'mirror'
  | 'measure'
  | 'face'
  | 'edge'
  | 'vertex'
  | 'section'
  | 'flip'
  | 'logo'
  | 'panel-left'
  | 'panel-right'
  | 'sun'
  | 'moon'
  | 'fit'
  | 'persp'
  | 'ortho'
  | 'help'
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
  | 'filter';

const PATHS: Record<IconName, ReactElement> = {
  extrude: (
    <>
      <path d="M2.5 9.5 6 6.5h7l-3.5 3z" />
      <path d="M2.5 9.5v-6l3.5-3h7v6l-3.5 3" />
      <path d="M2.5 3.5 6 6.5M9.5 3.5v6" />
    </>
  ),
  revolve: (
    <>
      <path d="M8 2v12" strokeDasharray="2 1.6" />
      <path d="M4 4.5a5.5 5.5 0 0 1 8 0" />
      <path d="M12 9.5a5.5 5.5 0 0 1-8 0" />
      <path d="M12 4.5 12 2.5M10.5 3.5 12 4.5 13.5 3.5" />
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
      <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" />
      <rect x="5" y="5" width="6" height="6" rx="0.6" strokeDasharray="1.6 1.4" />
    </>
  ),
  // A hole: the face of a block with a round hole in it, and the axis of the hole dashed through the middle.
  hole: (
    <>
      <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" />
      <circle cx="8" cy="8" r="2.6" fill="currentColor" fillOpacity="0.16" style={{ stroke: 'var(--accent)' }} />
      <path d="M8 1.5v2M8 12.5v2" strokeDasharray="1.4 1.2" />
    </>
  ),
  // A combine: two overlapping bodies (join, subtract and intersect are chosen in the dialog).
  boolean: (
    <>
      <circle cx="5.8" cy="8" r="4" />
      <circle cx="10.2" cy="8" r="4" strokeDasharray="1.4 1.2" />
    </>
  ),
  // A sweep: a profile at one end, carried along a curved path.
  sweep: (
    <>
      <rect x="1.2" y="10.2" width="3.2" height="3.2" rx="0.4" />
      <path d="M4.8 11.8 C 8.5 11.8 7.5 4 14.2 4.2" />
    </>
  ),
  // A loft: two sections, joined by lines that run between them.
  loft: (
    <>
      <rect x="1.2" y="9.6" width="4" height="4" rx="0.4" />
      <ellipse cx="11.6" cy="4.6" rx="2.8" ry="1.9" />
      <path d="M5.2 9.6 L9 6.5 M5.2 13.6 L9 6.5" strokeDasharray="1.3 1.1" />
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
      <rect x="2" y="3" width="12" height="10" rx="0.8" />
      <line x1="8" y1="1.5" x2="8" y2="14.5" strokeDasharray="1.6 1.4" />
    </>
  ),
  // A thread: a rod with a helix of slanted strokes across it.
  thread: (
    <>
      <rect x="4" y="1.5" width="8" height="13" rx="0.6" />
      <path d="M4 4.5 L12 6.5 M4 7.5 L12 9.5 M4 10.5 L12 12.5" />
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
      <rect x="1.8" y="9.4" width="3.6" height="3.6" rx="0.5" />
      <rect x="6.2" y="6.2" width="3.6" height="3.6" rx="0.5" strokeDasharray="1.2 1" />
      <rect x="10.6" y="2.9" width="3.6" height="3.6" rx="0.5" />
    </>
  ),
  // A mirror: a shape on one side of a dashed plane, and its reflection on the other.
  // Measure: a ruler with its ticks (P5-03).
  measure: (
    <>
      <path d="M2.5 11.5 L11.5 2.5 L13.5 4.5 L4.5 13.5 Z" />
      <path d="M5 9.5 L6.5 11 M7.5 7.5 L9 9 M10 5 L11.5 6.5" />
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
      <path d="M2.4 9.4h4.2v4.2H2.4z" />
      <path d="M8.6 2.4h5v5h-5z" />
      <path d="M6.6 9.4 8.6 7.4" />
    </>
  ),
  // Thicken: a solid outline with its offset wall dashed outside. Draft: a tapered wall on a base. Rib: a thin plate on a base.
  // Surface: a sheet with two wavy edges.
  thicken: (
    <>
      <path d="M3 5h8v7H3z" />
      <path d="M1.6 3.6h10.8v10.8H1.6z" strokeDasharray="1.6 1.4" />
    </>
  ),
  draft: (
    <>
      <path d="M2.2 13.2h11.6" />
      <path d="M4.6 2.8h6.8l2.4 10.4H2.2z" />
    </>
  ),
  rib: (
    <>
      <path d="M2.4 12.8h11.2" />
      <path d="M7 3.6h2v9.2H7z" />
    </>
  ),
  surface: (
    <>
      <path d="M2 4.6c2 1.6 4 1.6 6 0s4-1.6 6 0" />
      <path d="M2 11.4c2 1.6 4 1.6 6 0s4-1.6 6 0" />
      <path d="M2 4.6v6.8M14 4.6v6.8" />
    </>
  ),
  mirror: (
    <>
      <path d="M8 1.8v12.4" strokeDasharray="1.6 1.4" />
      <path d="M2.6 12.2 5.6 4.2 6.9 12.2z" />
      <path d="M13.4 12.2 10.4 4.2 9.1 12.2z" strokeDasharray="1.6 1.2" />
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
      <path d="M2.5 4.5 8 2l5.5 2.5V11L8 14 2.5 11z" fill="currentColor" fillOpacity="0.25" />
      <path d="M2.5 4.5 8 7l5.5-2.5M8 7v7" />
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
  logo: (
    <>
      <path d="M8 1.5 14 5v6l-6 3.5L2 11V5z" />
      <path d="M2 5l6 3.5L14 5M8 8.5v6" />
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
      <path d="M2.5 5.5 8 2.5l5.5 3v5L8 13.5l-5.5-3z" />
      <path d="M2.5 5.5 8 8.5l5.5-3M8 8.5v5" />
    </>
  ),
  ortho: (
    <>
      <rect x="3" y="3" width="10" height="10" rx="0.5" />
      <path d="M3 3l10 10M13 3 3 13" strokeOpacity="0.45" />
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
      <path d="M2 4.5 8 2l6 2.5v7L8 14l-6-2.5z" />
      <path d="M2 4.5 8 7l6-2.5M8 7v7" strokeOpacity="0.6" />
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
