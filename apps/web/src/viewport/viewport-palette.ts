import { PART_COLOURS } from '@cad/engine/render';
import type { Theme } from '../state/workspace-store';

/**
 * Colours the WebGL scene needs. Mirrors the CSS variables in styles/tokens.css,
 * so the grid and the DOM chrome stay in step. Each theme has its own set:
 * colours that read well on a dark background (the axis labels, for example)
 * are too pale on a light one. Grid colours are RGBA in 0..1; the rest are 0xRRGGBB.
 */
export interface ViewportPalette {
  gridMinor: readonly [number, number, number, number];
  gridMajor: readonly [number, number, number, number];
  /** Accent for selected items. */
  highlight: number;
  /** Pre-highlight colour for items under the pointer. */
  hover: number;
  /** Neutral marker colour for the origin point. */
  originMarker: number;
  /** Axis lines, arrows and labels, one colour per axis. */
  axisX: number;
  axisY: number;
  axisZ: number;
  /** Model body faces, tinted by the lights. */
  body: number;
  /** Crisp edge lines on bodies. */
  edge: number;
  /** Vertex markers on bodies. */
  vertex: number;
  /** Section cap, the solid colour of a cut surface. */
  cap: number;
  /** Reference plane fills, Top, Front and Right. */
  planeTop: number;
  planeFront: number;
  planeRight: number;
}

/** The colour of one part of an assembly, by its place among the bodies. The assembly guide has the same colours. */
export function partColour(place: number): number {
  const [r, g, b] = PART_COLOURS[place % PART_COLOURS.length]!;
  return (r << 16) | (g << 8) | b;
}

/** Fill colour of an origin plane in a palette. */
export function planeFillColor(palette: ViewportPalette, id: 'plane-xy' | 'plane-xz' | 'plane-yz'): number {
  if (id === 'plane-xy') return palette.planeTop;
  if (id === 'plane-xz') return palette.planeFront;
  return palette.planeRight;
}

export const VIEWPORT_PALETTES: Record<Theme, ViewportPalette> = {
  dark: {
    gridMinor: [0.62, 0.7, 0.82, 0.13],
    gridMajor: [0.62, 0.7, 0.82, 0.24],
    highlight: 0xf5b642,
    hover: 0x7cb8ff,
    originMarker: 0xe6e9ef,
    axisX: 0xef5b5b,
    axisY: 0x3fc774,
    axisZ: 0x4f8ff7,
    body: 0x8d9aae,
    edge: 0x0d1117,
    vertex: 0xe6e9ef,
    cap: 0xdfe6f0,
    planeTop: 0x3b82f6,
    planeFront: 0x22c55e,
    planeRight: 0xef4444,
  },
  light: {
    gridMinor: [0.16, 0.2, 0.28, 0.12],
    gridMajor: [0.16, 0.2, 0.28, 0.22],
    highlight: 0xe08a00,
    hover: 0x1f6feb,
    originMarker: 0x1c2330,
    axisX: 0xb42318,
    axisY: 0x13803c,
    axisZ: 0x1d4fd8,
    body: 0xc3ccd9,
    edge: 0x1b2230,
    vertex: 0x1b2230,
    cap: 0xc9d3e1,
    planeTop: 0x2563eb,
    planeFront: 0x16a34a,
    planeRight: 0xdc2626,
  },
};
