import type { SceneViewport } from './scene-viewport';
import type { ViewportCommand } from './viewport-types';

/**
 * Holds the live viewport so commands can reach it. Commands are a no-op when
 * no viewport is mounted, for example while the viewport shows an error.
 */
let active: SceneViewport | null = null;

export function attachViewport(viewport: SceneViewport): void {
  active = viewport;
}

export function detachViewport(viewport: SceneViewport): void {
  if (active === viewport) active = null;
}

export function runViewportCommand(command: ViewportCommand): void {
  active?.runCommand(command);
}

export function activeViewport(): SceneViewport | null {
  return active;
}
