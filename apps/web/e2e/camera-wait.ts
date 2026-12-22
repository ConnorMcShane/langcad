// One way for the end-to-end tests to wait for the camera: a press made while the camera turns to a plane lands where
// the view was a moment before, so every test waits for the turn to end before it reads pixels or presses.

import { expect, type Page } from '@playwright/test';

/** Waits until the viewport has no camera turn running. */
export async function settleCamera(page: Page): Promise<void> {
  // A camera turn can outlast the default 5 s when the whole suite runs in parallel: wait up to 30 s before failing.
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sketchStudio: { viewport(): { animating: boolean } } }).__sketchStudio.viewport().animating), { timeout: 30_000 }).toBe(false);
}
