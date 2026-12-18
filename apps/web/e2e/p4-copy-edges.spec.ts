// P4 copy edges, with real clicks at 1280 x 800. The block is 60 x 60 x 10 (x -30..30, y -30..30, z 0..10). A sketch opens on its
// top face; the Copy edges tool copies the top edge at y = -30 (a sketch line from (-30, -30) to (30, -30)). The triangle on
// that line, with its apex at the centre of the face, closes the profile: 60 x 30 / 2 = 900 mm2, extruded 10 mm as a new body,
// is 9000 mm3. The block stays 36000 mm3. The copied line is the triangle's base: the other two sides join its end points.

import { expect, test, type Page } from '@playwright/test';
import { bodyVolumes, clickWorld, makeBlock, open, waitIdle, type LocalWindow } from './pattern-helpers';
import { settleCamera } from './camera-wait';

const SHOT_DIR = '/private/tmp/claude-501/s/468759476169/scratchpad/p4-copy-edges/';

interface EntityView {
  kind: string;
  start?: string;
  end?: string;
}
interface SketchHook {
  snapshot(): { entities: EntityView[] } | null;
}

function sketchHook(page: Page) {
  return page.evaluate(() => {
    const s = (window as unknown as LocalWindow & { __sketchMode: SketchHook }).__sketchMode.snapshot();
    return s ? s.entities.map((e) => e.kind) : [];
  });
}

test.describe('copy edges into a sketch', () => {
  test('a top edge of a block is copied into a sketch on its top face, and an extrude of the sketch gives the expected volume', async ({ page }) => {
    test.setTimeout(240_000);
    const errors = await open(page);
    await makeBlock(page);

    // A sketch on the top face: Sketch with no face selected waits for a plane or flat face; the top face at z 10 is picked.
    await page.getByTestId('sketch-start').click();
    await expect(page.getByTestId('sketch-pick-prompt')).toHaveText('Pick a plane or a flat face');
    await settleCamera(page);
    await clickWorld(page, [0, 0, 10]);
    await expect(page.getByTestId('sketch-box')).toBeVisible();
    await expect(page.getByTestId('sketch-plane')).toHaveText('Face');
    await settleCamera(page);

    // The Copy edges tool, from the toolbar, and by its key (V).
    await page.getByTestId('sketch-tool-copyEdges').click();
    await expect(page.getByTestId('sketch-tool-copyEdges')).toHaveAttribute('aria-pressed', 'true');
    await clickWorld(page, [0, -30, 10]);
    await expect.poll(() => sketchHook(page)).toContain('projectedEdge');
    await expect(page.getByTestId('sketch-message')).toHaveCount(0);
    await page.screenshot({ path: SHOT_DIR + 'copied-edge.png' });

    // A click on a face is refused in words, and the copy is not added.
    await clickWorld(page, [0, 0, 10]);
    await expect(page.getByTestId('sketch-message')).toContainText('face');
    expect((await sketchHook(page)).filter((k) => k === 'projectedEdge')).toHaveLength(1);

    // Close the copy tool with Escape, then draw the two other sides with the Line tool, from the copied line's end points
    // (each click snaps to the point it lands on): (30, -30) to the apex at the centre of the face, then back to (-30, -30).
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('sketch-tool-copyEdges')).toHaveAttribute('aria-pressed', 'false');
    await page.keyboard.press('l');
    await clickWorld(page, [30, -30, 10]);
    await clickWorld(page, [0, 0, 10]);
    await clickWorld(page, [-30, -30, 10]);
    await page.keyboard.press('Escape');
    await settleCamera(page);

    await page.getByTestId('sketch-finish').click();
    await expect(page.getByTestId('sketch-box')).toHaveCount(0);

    // The document keeps the copied edge with its source, as a stored extra of the sketch (ADR-015).
    const stored = await page.evaluate(() => {
      const doc = (window as unknown as LocalWindow).__sketchStudio.modelling().document as unknown as {
        features: { kind: string; extraEntities?: { kind: string }[] }[];
      };
      return doc.features.filter((f) => f.kind === 'sketch').flatMap((f) => (f.extraEntities ?? []).map((e) => e.kind));
    });
    expect(stored).toContain('projectedEdge');

    await page.getByTestId('new-extrude').click();
    await expect(page.getByTestId('feature-dialog')).toBeVisible();
    await expect(page.locator('input[data-testid^="region-sk_"]:checked')).toHaveCount(1);
    await page.getByTestId('field-distance').fill('10 mm');
    await page.getByTestId('op-newBody').click();
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
    await waitIdle(page);

    // The triangle's solid: 900 mm2 x 10 mm = 9000 mm3, beside the 36000 mm3 block.
    await expect
      .poll(async () => {
        const v = (await bodyVolumes(page)).sort((a, b) => a - b);
        return v.length === 2 && Math.abs(v[0]! - 9000) / 9000 < 0.001 && Math.abs(v[1]! - 36000) / 36000 < 0.001;
      }, { timeout: 30_000 })
      .toBe(true);
    await page.screenshot({ path: SHOT_DIR + 'extruded.png' });
    expect(errors).toEqual([]);
  });
});
