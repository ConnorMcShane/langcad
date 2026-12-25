// What the 3D view takes and tells: commands, snapshots and its own error.

import type { Projection } from '../state/workspace-store';
import type { StandardView, Vec3 } from './camera-math';
import type { HighlightMap } from './origin-graphics';
import type { Follow } from './viewport-input';
import type { Rows3 } from './view-cube-math';
import type { SectionPlane } from './section';

/**
 * Camera commands. `view` uses a named standard view, `orient` looks from any
 * direction (used by the view cube's edge and corner plates), and `fit` frames the content.
 */
export type ViewportCommand =
  | { type: 'view'; view: StandardView }
  | { type: 'orient'; direction: Vec3 }
  | { type: 'fit' }
  /** Moves the view's centre to a point, keeping the orientation and the distance (P7-05: a result's place in the list). */
  | { type: 'focus'; point: Vec3 };

export interface CameraFrame {
  /** World-to-view rotation rows, used by the DOM view cube. */
  rows: Rows3;
  projection: Projection;
}

export interface BodySnapshot {
  id: string;
  faces: number;
  edges: number;
  vertices: number;
  /** True once the BVH is attached, so faces under the pointer can be picked. */
  pickReady: boolean;
  error: string | null;
}

export interface ViewportSnapshot {
  projection: Projection;
  target: Vec3;
  position: Vec3;
  azimuth: number;
  polar: number;
  distance: number;
  animating: boolean;
  gridSpacing: number;
  /** Highlight state keyed by selectionKey. */
  highlights: HighlightMap;
  selection: string[];
  hover: string | null;
  bodies: BodySnapshot[];
  section: SectionPlane | null;
  /** Radius of the content, used for fit and as the model scale for picking slack. */
  contentRadius: number;
  /** Half-size the section cap is currently drawn to. It must cover the content. */
  capRadius: number;
  /** Axis colours in use, as 0xRRGGBB. */
  axisColors: { x: number; y: number; z: number };
}

/** GPU and scene counts, for the resource-growth test and the dev page. */
export interface ViewportResourceStats {
  geometries: number;
  textures: number;
  programs: number;
  bodies: number;
}

export class ViewportError extends Error {}

/** Takes hold of a part at a place on it. Gives back what follows the pointer, or null when the part cannot move. */
export type PartDrag = (bodyId: string, at: Vec3, project: (p: Vec3) => { x: number; y: number }) => Follow | null;
