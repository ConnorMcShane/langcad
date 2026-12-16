// A press made while the camera is turning lands on the drawing as the view is once the turn completes. The turn is
// started and the press is dispatched in the same task, so the press is certain to be made mid-turn.

import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';

type Pt = { x: number; y: number };
interface LocalWindow {
  __sketchMode: {
    planeToPixel(p: Pt): Pt | null;
    snapshot(): { entities: { kind: string; x?: number; y?: number }[] } | null;
  };
  __sketchStudio: { viewport(): { animating: boolean }; turnCamera(dAzimuth: number): void };
}

async function openApp(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('camera-turn-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('camera-turn-init', '1');
    }
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
}

test('a press made during a camera turn is placed on the drawing as the finished view shows it', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('sketch-start').click();
  await page.locator('[data-reference-id="plane-xy"]').first().click();
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.snapshot() !== null)).toBe(true);
  await settleCamera(page);
  await page.keyboard.press('r');

  // The pixel the user aims at, in the view on screen before the turn.
  const aim = await page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.planeToPixel({ x: -30, y: -20 }));
  expect(aim).not.toBeNull();
  const a = aim!;

  // Start a turn and press in the same task: the camera has not moved yet, so the press is made mid-turn.
  await page.evaluate(({ x, y }) => {
    const w = window as unknown as LocalWindow;
    w.__sketchStudio.turnCamera(0.5);
    const canvas = document.querySelector('[data-testid="viewport-canvas"]') as HTMLElement;
    // A synthetic pointer is not an active one, so the browser refuses to capture it; the capture calls are no-ops here.
    canvas.setPointerCapture = () => undefined;
    canvas.releasePointerCapture = () => undefined;
    const init = { clientX: x, clientY: y, bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true };
    canvas.dispatchEvent(new PointerEvent('pointermove', { ...init, buttons: 0 }));
    canvas.dispatchEvent(new PointerEvent('pointerdown', { ...init, button: 0, buttons: 1 }));
    canvas.dispatchEvent(new PointerEvent('pointerup', { ...init, button: 0, buttons: 0 }));
    delete (canvas as Partial<HTMLElement>).setPointerCapture;
    delete (canvas as Partial<HTMLElement>).releasePointerCapture;
  }, a);

  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.viewport().animating)).toBe(false);
  await settleCamera(page);

  // The second corner, pressed with the mouse in the finished view (the rectangle needs two corners).
  const b = await page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.planeToPixel({ x: 30, y: 20 }));
  await page.mouse.move(b!.x, b!.y);
  await page.mouse.down();
  await page.mouse.up();
  await page.keyboard.press('Escape');

  // The placed point must sit under the pressed pixel in the finished view. A press placed in the view that was current
  // at the press would land elsewhere, by the whole turn.
  const placed = await page.evaluate(() => {
    const w = window as unknown as LocalWindow;
    const pts = (w.__sketchMode.snapshot()?.entities ?? []).filter((e) => e.kind === 'point' && e.x !== undefined && e.y !== undefined);
    return pts.map((e) => w.__sketchMode.planeToPixel({ x: e.x!, y: e.y! }));
  });
  const near = (p: Pt | null, q: Pt) => (p ? Math.hypot(p.x - q.x, p.y - q.y) : Infinity);
  expect(Math.min(...placed.map((p) => near(p, a)))).toBeLessThan(6);
});
