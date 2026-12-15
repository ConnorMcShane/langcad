// Revolve axes: the sketch lines a revolve can use, described in words, and the viewport highlight that shows one
// while its choice is hovered or focused. Pure geometry and a viewport overlay; no React in this file.

import { BufferGeometry, Float32BufferAttribute, Line, LineBasicMaterial } from 'three';
import type { PlaneRef, SketchEntity } from '@cad/document';
import { REFERENCE_PLANES } from '../../model/reference-geometry';
import { workspaceStore } from '../../state/workspace-store';
import type { Vec3 } from '../../viewport/camera-math';
import { VIEWPORT_PALETTES } from '../../viewport/viewport-palette';
import { activeViewport } from '../../viewport/viewport-registry';

export interface AxisLine {
  /** The sketch line's id, as the revolve feature stores it. */
  readonly id: string;
  /** "Line 2, 20 mm, vertical": the name the dialog shows. */
  readonly label: string;
  readonly start: readonly [number, number];
  readonly end: readonly [number, number];
}

/** A length to two decimals with no trailing zeros, for a description. Never an exponent. */
function roundMm(v: number): string {
  const r = Math.round(v * 100) / 100;
  return (Object.is(r, -0) ? 0 : r).toString();
}

/** How a sketch line lies in its plane: horizontal, vertical, or at an angle from the x axis. */
export function lineOrientation(dx: number, dy: number): string {
  const eps = 1e-9;
  if (Math.abs(dy) < eps) return 'horizontal';
  if (Math.abs(dx) < eps) return 'vertical';
  // Folded into 0 to 180 degrees, so that a line and its reverse read the same.
  let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  if (deg < 0) deg += 180;
  return `at ${roundMm(deg)} deg`;
}

/** The lines of a sketch, numbered in the order the sketch holds them, with a description of each. */
export function axisLinesOf(entities: readonly SketchEntity[]): AxisLine[] {
  const points = new Map<string, readonly [number, number]>();
  for (const e of entities) if (e.kind === 'point') points.set(e.id, [e.x, e.y]);
  const out: AxisLine[] = [];
  let n = 0;
  for (const e of entities) {
    if (e.kind !== 'line') continue;
    n++;
    const a = points.get(e.start);
    const b = points.get(e.end);
    if (!a || !b) continue;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const length = Math.hypot(dx, dy);
    out.push({
      id: e.id,
      label: `Line ${n}, ${roundMm(length)} mm, ${lineOrientation(dx, dy)}`,
      start: a,
      end: b,
    });
  }
  return out;
}

/** The world-space ends of a sketch line on an origin plane, or null for a plane this file does not place. */
export function axisWorldSegment(plane: PlaneRef, start: readonly [number, number], end: readonly [number, number]): [Vec3, Vec3] | null {
  if (plane.kind !== 'origin') return null;
  const def = REFERENCE_PLANES.find((p) => p.plane === plane.plane);
  if (!def) return null;
  const at = (p: readonly [number, number]): Vec3 => [
    def.frame.x[0] * p[0] + def.frame.y[0] * p[1],
    def.frame.x[1] * p[0] + def.frame.y[1] * p[1],
    def.frame.x[2] * p[0] + def.frame.y[2] * p[1],
  ];
  return [at(start), at(end)];
}

/**
 * Draws one segment over the model in the viewport's highlight colour. Returns a function that removes it, or null
 * when no viewport is mounted. The overlay is drawn after the bodies, so the line is never hidden by them.
 */
export function showSegment(segment: [Vec3, Vec3]): (() => void) | null {
  const viewport = activeViewport();
  if (!viewport) return null;
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([...segment[0], ...segment[1]], 3));
  const material = new LineBasicMaterial({ color: VIEWPORT_PALETTES[workspaceStore.getState().theme].highlight });
  const line = new Line(geometry, material);
  const remove = viewport.addOverlay({
    object: line,
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  });
  return () => {
    remove();
    geometry.dispose();
    material.dispose();
  };
}
