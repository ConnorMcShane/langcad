/**
 * Sketch colours for each theme. Dark and light each have their own set, so
 * under-constrained, fully constrained, conflicting, selected and hovered
 * geometry all read clearly. Values are 0xRRGGBB.
 */
import type { Theme } from '../../state/workspace-store';

export interface SketchPalette {
  /** Geometry whose solver state is unknown (no solver connected). */
  readonly ink: number;
  /** Under-constrained geometry (free motion left). */
  readonly under: number;
  /** Fully constrained geometry. */
  readonly fully: number;
  /** Geometry in a conflict or redundancy. */
  readonly conflict: number;
  readonly selected: number;
  readonly hover: number;
  readonly construction: number;
  /** Tool preview and the geometry being drawn. */
  readonly preview: number;
  /** Pieces a tool is about to remove (Trim). Red in both themes, and never used for anything else. */
  readonly removal: number;
  /** Dashed inference lines. */
  readonly guide: number;
  /** Dimension lines and extension lines. */
  readonly dimension: number;
  /** Fill of closed regions, with its alpha. */
  readonly region: number;
  readonly regionAlpha: number;
  readonly point: number;
  /** Badge and snap-marker colour in the DOM layer. */
  readonly accentCss: string;
  readonly conflictCss: string;
}

export const SKETCH_PALETTES: Record<Theme, SketchPalette> = {
  dark: {
    ink: 0xdfe5ef,
    under: 0x5fb0ff,
    fully: 0xf1f4f9,
    conflict: 0xff6b6b,
    selected: 0xf5b642,
    hover: 0x9fd0ff,
    construction: 0x7d8799,
    preview: 0x9fd0ff,
    removal: 0xff5c5c,
    guide: 0xf5b642,
    dimension: 0xaab3c2,
    region: 0x5c9bff,
    regionAlpha: 0.14,
    point: 0xf1f4f9,
    accentCss: '#f5b642',
    conflictCss: '#ff6b6b',
  },
  light: {
    ink: 0x1b2231,
    under: 0x1f6feb,
    fully: 0x111722,
    conflict: 0xd92d20,
    selected: 0xe08a00,
    hover: 0x3d8bfd,
    construction: 0x8a94a6,
    preview: 0x1f6feb,
    removal: 0xd7261e,
    guide: 0xe08a00,
    dimension: 0x4a5466,
    region: 0x1f6feb,
    regionAlpha: 0.1,
    point: 0x111722,
    accentCss: '#e08a00',
    conflictCss: '#d92d20',
  },
};
