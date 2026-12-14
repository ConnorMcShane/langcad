import type { Theme } from '../state/workspace-store';

/**
 * Colours the WebGL scene needs. Mirrors the CSS variables in styles/tokens.css,
 * so the grid and the DOM chrome stay in step. Values are RGBA in 0..1.
 */
export interface ViewportPalette {
  gridMinor: readonly [number, number, number, number];
  gridMajor: readonly [number, number, number, number];
  /** Accent used for selection and hover highlights. */
  highlight: number;
  /** Neutral marker colour for the origin point. */
  originMarker: number;
}

export const VIEWPORT_PALETTES: Record<Theme, ViewportPalette> = {
  dark: {
    gridMinor: [0.62, 0.7, 0.82, 0.13],
    gridMajor: [0.62, 0.7, 0.82, 0.24],
    highlight: 0xf5b642,
    originMarker: 0xe6e9ef,
  },
  light: {
    gridMinor: [0.16, 0.2, 0.28, 0.12],
    gridMajor: [0.16, 0.2, 0.28, 0.22],
    highlight: 0xe08a00,
    originMarker: 0x1c2330,
  },
};
