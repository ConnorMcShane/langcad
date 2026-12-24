// Dialogs that pick in the view (hole, pattern, plane) move the view clear of their box when the sample part lies under it.
// Cancelling puts the view back where it was, unless the user has moved it while the dialog was open; OK keeps it.
// Real clicks and keys at 1280 px.

import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { pressTool } from './support/tools';

type Snap = { target: [number, number, number]; azimuth: number; polar: number; distance: number; animating: boolean };
type Hook = { __sketchStudio: { viewport(): Snap } };
type BodiesHook = { __sketchStudio: { bodies(): Record<string, unknown> } };

async function openApp(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('dialog-view-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('dialog-view-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  // The project is still opening for a moment ("Still opening"): the sample is loaded only once it is saved, so the click is not lost.
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 60_000 });
  await page.getByTestId('sample-part').click();
  // The sample part is built by the kernel, which can take seconds. Wait for the body itself: a view read before it exists
  // is the empty scene, and the waits below would then time out on a body that is still being built.
  await expect.poll(async () => Object.keys(await page.evaluate(() => (window as unknown as BodiesHook).__sketchStudio.bodies())).length, { timeout: 60_000 }).toBeGreaterThan(0);
  await settleCamera(page);
}

async function view(page: Page): Promise<Snap> {
  return page.evaluate(() => (window as unknown as Hook).__sketchStudio.viewport());
}

/** Waits until the view has moved sideways (the sample part was under the dialog box). */
async function waitForMove(page: Page, from: Snap): Promise<void> {
  await expect
    .poll(async () => {
      const v = await view(page);
      return Math.hypot(v.target[0] - from.target[0], v.target[1] - from.target[1]);
    })
    .toBeGreaterThan(1);
  await settleCamera(page);
}

async function sameTarget(a: Snap, b: Snap): Promise<boolean> {
  return [0, 1, 2].every((k) => Math.abs(a.target[k as 0 | 1 | 2] - b.target[k as 0 | 1 | 2]) < 1e-3) && Math.abs(a.distance - b.distance) < 1e-3;
}

test('hole, pattern and plane put the view back where it was when they are cancelled', async ({ page }) => {
  test.setTimeout(180_000);
  await openApp(page);
  const start = await view(page);

  for (const [open, dialog] of [
    ['new-hole', 'hole'],
    ['new-pattern', 'pattern'],
    ['new-plane', 'plane'],
  ] as const) {
    await pressTool(page, open);
    if (dialog === 'plane') await expect(page.getByTestId('plane-dialog')).toBeVisible();
    else await expect(page.getByTestId('feature-dialog')).toBeVisible();
    await waitForMove(page, start);
    expect(await sameTarget(await view(page), start)).toBe(false);

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
    await expect(page.getByTestId('plane-dialog')).toHaveCount(0);
    await settleCamera(page);
    expect(await sameTarget(await view(page), start), `${dialog}: the view returns to where it was`).toBe(true);
  }
});

test('when the user moves the view while a dialog is open, cancelling leaves the view where the user put it', async ({ page }) => {
  test.setTimeout(180_000);
  await openApp(page);
  const start = await view(page);

  await page.getByTestId('new-hole').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await waitForMove(page, start);

  // The user zooms in on the view while the dialog is open.
  const box = await page.getByTestId('viewport-canvas').boundingBox();
  await page.mouse.move(box!.x + box!.width * 0.6, box!.y + box!.height * 0.5);
  await page.mouse.wheel(0, -300);
  await settleCamera(page);
  const moved = await view(page);
  expect(moved.distance).not.toBeCloseTo(start.distance, 0);

  await page.keyboard.press('Escape');
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await settleCamera(page);
  expect(await sameTarget(await view(page), moved), 'the view the user chose stays').toBe(true);
});

test('Escape cancels the plane dialog even when the focus is on the toolbar', async ({ page }) => {
  test.setTimeout(120_000);
  await openApp(page);
  await page.getByTestId('new-plane').click();
  await expect(page.getByTestId('plane-dialog')).toBeVisible();
  // The focus is on the toolbar button, not in the dialog.
  await page.getByTestId('new-plane').focus();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('plane-dialog')).toHaveCount(0);
});
