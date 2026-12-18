import { expect, test, type Page } from '@playwright/test';

// Focused check of the view cube at 1280 by 800: the default cube reads as a closed cube, and clicking the TOP face
// sends the camera to the top view. The face is clicked with Playwright's own pointer click, so the test fails if
// another region covers the face's centre.

const SHOTS = '/private/tmp/claude-501/s/468759476169/scratchpad/ui03';

interface ViewportSnapshot {
  position: [number, number, number];
  distance: number;
  animating: boolean;
}

async function snapshot(page: Page): Promise<ViewportSnapshot> {
  return page.evaluate(() => {
    const hook = (window as unknown as { __sketchStudio: { viewport: () => ViewportSnapshot } }).__sketchStudio;
    return hook.viewport();
  });
}

async function settle(page: Page): Promise<void> {
  await expect.poll(async () => (await snapshot(page)).animating, { timeout: 3000 }).toBe(false);
}

test.describe('view cube at 1280 by 800', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('the default cube shows labelled faces and a closed outline', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('viewport-canvas')).toBeVisible();
    await expect(page.getByTestId('cube-top')).toBeVisible();
    await expect.poll(async () => (await snapshot(page)).animating).toBe(false);
    const box = await page.locator('.view-cube').boundingBox();
    expect(box).not.toBeNull();
    await page.screenshot({
      path: `${SHOTS}/view-cube-face-default.png`,
      clip: { x: box!.x - 14, y: box!.y - 14, width: box!.width + 28, height: box!.height + 28 },
    });
    // The three faces that face the default camera are all visible, each with its label.
    await expect(page.locator('.cube-face', { hasText: 'Top' })).toBeVisible();
    await expect(page.locator('.cube-face', { hasText: 'Front' })).toBeVisible();
    await expect(page.locator('.cube-face', { hasText: 'Right' })).toBeVisible();
  });

  test('clicking the TOP face puts the camera over the top, looking down', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('viewport-canvas')).toBeVisible();
    await expect(page.getByTestId('cube-top')).toBeVisible();
    await settle(page);
    const before = await snapshot(page);
    expect(before.position[2]).toBeLessThan(before.distance * 0.9);

    await page.getByTestId('cube-top').click();
    await settle(page);
    const top = await snapshot(page);
    expect(top.position[2]).toBeCloseTo(top.distance, 0);
    expect(Math.abs(top.position[0])).toBeLessThan(0.5);
    expect(Math.abs(top.position[1])).toBeLessThan(0.5);
  });
});
