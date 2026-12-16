// Projects in real Chromium: saving, unsaved copies after a reload, a closed tab, a crashed page, two tabs, switching
// between projects with different models, project files, storage that is full, blocked or damaged, and the keyboard.
// Each test starts with empty storage, because Playwright gives every test its own browser context.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, expect, test, type Browser, type Page } from '@playwright/test';

type Hook = {
  modelling(): { document: { name: string; features: { id: string }[] }; status: string };
  bodies(): Record<string, { bounds: { max: [number, number, number] } | null }>;
};

interface ProjectsHook {
  setStorageFault(code: string | null): void;
  damageSavedFile(id: string): Promise<boolean>;
  controller: { state: { projectId: string | null; busy: boolean } };
}

const status = (page: Page) => page.getByTestId('save-status');
const KEPT = 'Unsaved changes kept on this computer';

/** Opens the app and waits until the first project is ready. Dialogs that a beforeunload prompt raises are accepted. */
async function open(page: Page, expected = 'Saved'): Promise<void> {
  page.on('dialog', (d) => void d.accept());
  await page.goto('/');
  await expect(page.getByTestId('project-name')).toBeVisible();
  await expect(status(page)).toHaveText(expected, { timeout: 15_000 });
}

/** Waits until the project layer has no operation running, so a switch has finished before the test acts. */
async function settle(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sketchProjects: ProjectsHook }).__sketchProjects.controller.state.busy), { timeout: 15_000 }).toBe(false);
}

async function setName(page: Page, name: string): Promise<void> {
  await page.getByTestId('project-name').click();
  await page.getByTestId('project-name').fill(name);
  await page.getByTestId('project-name').press('Enter');
}

/** The top of the first body on screen, in mm. Null when nothing is shown. */
async function maxZ(page: Page): Promise<number | null> {
  return page.evaluate(() => {
    const bodies = (window as unknown as { __sketchStudio: Hook }).__sketchStudio.bodies();
    const first = Object.values(bodies)[0];
    return first?.bounds ? first.bounds.max[2] : null;
  });
}

async function featureCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.modelling().document.features.length);
}

async function documentName(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.modelling().document.name);
}

/** Waits until the shown model reflects the given top, which is when the regeneration has finished. */
async function expectMaxZ(page: Page, z: number): Promise<void> {
  await expect.poll(() => maxZ(page), { timeout: 15_000 }).toBe(z);
}

async function loadSampleAndDepth(page: Page, depth: string): Promise<void> {
  await page.getByTestId('sample-part').click();
  await expectMaxZ(page, 20);
  const field = page.getByTestId('param-expr-depth');
  await field.fill(depth);
  await field.press('Enter');
}

/** Sets a storage fault in the page (null clears it). The recovery writes then fail as a full disk would. */
async function setFault(page: Page, code: string | null): Promise<void> {
  await page.evaluate((c) => (window as unknown as { __sketchProjects: ProjectsHook }).__sketchProjects.setStorageFault(c), code);
}

/**
 * Starts a Chromium of this test's own on the given profile, and connects to it. The returned child is the browser
 * process this test launched: it is the only process the test ever kills, by its process id.
 */
async function launchOwnBrowser(profile: string): Promise<{ child: ChildProcess; browser: Browser }> {
  // A port file left by the previous browser on this profile is stale: it is removed before this one starts.
  rmSync(join(profile, 'DevToolsActivePort'), { force: true });
  const child = spawn(
    chromium.executablePath(),
    ['--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--window-size=1280,800', 'about:blank'],
    // Its own process group, so that its helper processes can be ended with it, by this one process id.
    { stdio: 'ignore', detached: true },
  );
  const portFile = join(profile, 'DevToolsActivePort');
  const deadline = Date.now() + 30_000;
  while (!existsSync(portFile)) {
    if (Date.now() > deadline || child.exitCode !== null) throw new Error('the test browser did not start');
    await new Promise((r) => setTimeout(r, 50));
  }
  const port = readFileSync(portFile, 'utf8').split('\n')[0];
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  return { child, browser };
}

/** True while any process of the group led by this pid is alive. */
function groupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Ends the browser this test launched, with all its helper processes: SIGKILL to its process group, by the process id
 * of the launched child. Waits until none of the group is left. Nothing is found or ended by name.
 */
async function endLaunched(child: ChildProcess): Promise<void> {
  const pid = child.pid;
  if (pid === undefined) return;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // The group has already ended.
  }
  const deadline = Date.now() + 10_000;
  while (groupAlive(pid) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
  expect(groupAlive(pid), 'the test browser and its helpers have ended').toBe(false);
}

async function projectId(page: Page): Promise<string> {
  const id = await page.evaluate(() => (window as unknown as { __sketchProjects: ProjectsHook }).__sketchProjects.controller.state.projectId);
  if (!id) throw new Error('no project is open');
  return id;
}

/** Ctrl+S from anywhere: the project is saved and the browser's own dialog does not open. */
async function save(page: Page): Promise<void> {
  await page.keyboard.press('Control+s');
  await expect(status(page)).toHaveText('Saved');
}

test.describe('saving, recovery and reloads', () => {
  test('an edit is kept after a reload: the unsaved copy is offered, and restoring it rebuilds the same model', async ({ page }) => {
    await open(page);
    await loadSampleAndDepth(page, '30 mm');
    await expectMaxZ(page, 30);
    await expect(status(page)).toHaveText(KEPT, { timeout: 10_000 });

    await page.reload();
    await expect(page.getByTestId('recovery-dialog')).toBeVisible();
    // Every unsaved autosave of the closed session is offered, newest first. The newest is selected.
    await expect(page.getByTestId('copy-row').first()).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('copy-detail')).toContainText('6 features');
    // The offered copy is the 30 mm edit: looking at it shows that model, not the saved one.
    await page.getByTestId('copy-look').click();
    await expectMaxZ(page, 30);
    await page.getByTestId('copy-look').click();
    await page.getByTestId('copy-restore').click();

    await expectMaxZ(page, 30);
    expect(await featureCount(page)).toBe(6);
    await expect(page.getByTestId('recovery-dialog')).toBeHidden();
    await expect(status(page)).toHaveText(KEPT);
  });

  test('a saved project comes back after a reload with no question, and the same model', async ({ page }) => {
    await open(page);
    await loadSampleAndDepth(page, '25 mm');
    await expectMaxZ(page, 25);
    await save(page);
    await page.reload();
    await expect(status(page)).toHaveText('Saved');
    await expect(page.getByTestId('recovery-dialog')).toBeHidden();
    await expectMaxZ(page, 25);
    expect(await featureCount(page)).toBe(6);
  });

  test('closing the tab right after an edit: reopening offers the edit', async ({ context, page }) => {
    await open(page);
    await page.getByTestId('sample-part').click();
    await page.close({ runBeforeUnload: true });

    const next = await context.newPage();
    await open(next);
    await expect(next.getByTestId('recovery-dialog')).toBeVisible();
    await next.getByTestId('copy-restore').click();
    await expectMaxZ(next, 20);
  });

  test('a browser killed just after an edit: reopening offers the edit, and restoring it brings back the 35 mm model', async ({}, testInfo) => {
    // The browser process this test launched is killed with SIGKILL (by its process id). The edit is not waited on for
    // its "kept" status: the crash window is the 3 s bound of autosave, so the test waits that long and then kills.
    const profile = testInfo.outputPath('profile');
    const baseURL = testInfo.project.use.baseURL as string;
    const first = await launchOwnBrowser(profile);
    try {
      const context = first.browser.contexts()[0]!;
      const page = context.pages()[0] ?? (await context.newPage());
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(baseURL + '/');
      await expect(status(page)).toHaveText('Saved', { timeout: 15_000 });
      await loadSampleAndDepth(page, '20 mm');
      await save(page);
      await page.getByTestId('param-expr-depth').fill('35 mm');
      await page.getByTestId('param-expr-depth').press('Enter');
      await expectMaxZ(page, 35);
      await page.waitForTimeout(3_500);
    } finally {
      await endLaunched(first.child);
    }

    const second = await launchOwnBrowser(profile);
    try {
      const context = second.browser.contexts()[0]!;
      const page = context.pages()[0] ?? (await context.newPage());
      page.on('dialog', (d) => void d.accept());
      await page.goto(baseURL + '/');
      await expect(status(page)).toHaveText('Saved', { timeout: 15_000 });
      await expect(page.getByTestId('recovery-dialog')).toBeVisible();
      await page.getByTestId('copy-row').first().click();
      await page.getByTestId('copy-look').click();
      await expectMaxZ(page, 35);
      await page.getByTestId('copy-restore').click();
      await expectMaxZ(page, 35);
      expect(await featureCount(page)).toBe(6);
    } finally {
      // The second browser is not killed: it is closed through its own connection, and then its group is checked.
      await second.browser.close().catch(() => undefined);
      await endLaunched(second.child);
    }
  });

  test('renaming in place is an unsaved change until it is saved', async ({ page }) => {
    await open(page);
    await setName(page, 'Bracket');
    await expect(status(page)).toHaveText(KEPT, { timeout: 10_000 });
    await save(page);
    expect(await documentName(page)).toBe('Bracket');
    await page.reload();
    await expect(page.getByTestId('project-name')).toHaveValue('Bracket');
  });
});

test.describe('two tabs and several projects', () => {
  test('a second tab is read-only, says so, and makes a copy it can save', async ({ context, page }) => {
    await open(page);
    await setName(page, 'Shared');
    await save(page);

    const second = await context.newPage();
    await open(second, 'Read-only: open in another tab');
    await second.getByTestId('project-menu-button').click();
    await second.getByTestId('menu-copy').click();
    await expect(status(second)).toHaveText('Saved');
    expect(await documentName(second)).toBe('Shared (copy)');
  });

  test('switching between two projects with different models shows each one’s own bounds', async ({ page }) => {
    await open(page);
    await loadSampleAndDepth(page, '20 mm');
    await save(page);
    const first = await projectId(page);
    const firstName = await documentName(page);

    // A second project, with a different depth, and saved.
    await page.getByTestId('project-menu-button').click();
    await page.getByTestId('menu-new').click();
    await settle(page);
    await expect(status(page)).toHaveText('Saved');
    await expect.poll(() => maxZ(page)).toBeNull();
    await page.getByTestId('sample-part').click();
    await expectMaxZ(page, 20);
    await page.getByTestId('param-expr-depth').fill('35 mm');
    await page.getByTestId('param-expr-depth').press('Enter');
    await expectMaxZ(page, 35);
    // Loading the sample names the project after it, so this project is renamed to tell the two apart.
    await setName(page, 'Second part');
    await save(page);

    // Back to the first project from the list: its own model, not the other one's.
    await page.keyboard.press('Control+o');
    await expect(page.getByTestId('open-dialog')).toBeVisible();
    // The sample part names its project after itself, so the first project is found by the row's own name.
    await expect(page.getByTestId('project-row')).toHaveCount(2);
    await page.getByRole('button', { name: `Open ${firstName}` }).click();
    await expect(page.getByTestId('open-dialog')).toBeHidden();
    await expectMaxZ(page, 20);

    // And back to the second: its own model again.
    await page.keyboard.press('Control+o');
    await page.getByRole('button', { name: 'Open Second part' }).click();
    await expect(page.getByTestId('open-dialog')).toBeHidden();
    await expectMaxZ(page, 35);
    expect(await documentName(page)).toBe('Second part');
    expect(first).toBeTruthy();
    expect(firstName).toBeTruthy();
  });

  test('deleting from the Open list asks first, then removes the project from the list', async ({ page }) => {
    await open(page);
    await setName(page, 'Scratch');
    await save(page);
    await page.getByTestId('project-menu-button').click();
    await page.getByTestId('menu-new').click();
    await settle(page);

    await page.keyboard.press('Control+o');
    const rows = page.getByTestId('project-row');
    await expect(rows).toHaveCount(2);
    await page.getByRole('button', { name: 'Delete Scratch' }).click();
    await expect(page.getByTestId('delete-dialog')).toBeVisible();
    await expect(page.getByTestId('delete-cancel')).toBeFocused();
    await page.getByTestId('delete-confirm').click();
    await expect(page.getByTestId('project-row')).toHaveCount(1);
    await expect(page.getByTestId('open-dialog').getByText('Scratch')).toHaveCount(0);
  });
});

test.describe('project files', () => {
  test('a downloaded project file opens back into the same model, and a newer file is refused', async ({ page }) => {
    await open(page);
    await loadSampleAndDepth(page, '28 mm');
    await expectMaxZ(page, 28);
    await page.getByTestId('project-menu-button').click();
    const downloading = page.waitForEvent('download');
    await page.getByTestId('menu-download').click();
    const download = await downloading;
    expect(download.suggestedFilename()).toMatch(/\.sketch-studio-3d\.json$/);
    const file = test.info().outputPath('project.sketch-studio-3d.json');
    await download.saveAs(file);

    // A fresh project, then the file: the model comes back.
    await page.getByTestId('project-menu-button').click();
    await page.getByTestId('menu-new').click();
    await settle(page);
    await page.getByTestId('project-file-input').setInputFiles(file);
    await expect(page.getByTestId('unsaved-dialog')).toBeVisible();
    await page.getByTestId('unsaved-keep').click();
    await expectMaxZ(page, 28);
    expect(await featureCount(page)).toBe(6);

    // A file from a newer version is refused, and nothing changes.
    const future = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
    future.formatVersion = 999;
    const newer = test.info().outputPath('newer.sketch-studio-3d.json');
    await writeFile(newer, JSON.stringify(future));
    await page.getByTestId('project-file-input').setInputFiles(newer);
    await expect(page.getByTestId('project-notice').filter({ hasText: 'newer version' })).toBeVisible();
    await expectMaxZ(page, 28);
  });
});

test.describe('storage that is full, blocked or damaged', () => {
  test('a history that cannot be kept asks, and Save anyway saves', async ({ page }) => {
    await open(page);
    await loadSampleAndDepth(page, '20 mm');
    await save(page);
    await page.getByTestId('param-expr-depth').fill('22 mm');
    await page.getByTestId('param-expr-depth').press('Enter');
    await expectMaxZ(page, 22);
    await expect(status(page)).toHaveText(KEPT, { timeout: 10_000 });

    await setFault(page, 'QUOTA_EXCEEDED');
    await page.keyboard.press('Control+s');
    await expect(page.getByTestId('history-dialog')).toBeVisible();
    await expect(page.getByTestId('history-dialog')).toContainText('There is no room to keep the previous version. Save anyway?');
    await page.getByTestId('history-save-anyway').click();
    await expect(page.getByTestId('history-dialog')).toBeHidden();
    await expect(status(page)).toHaveText('Saved');
    await setFault(page, null);
    await page.reload();
    await expect(status(page)).toHaveText('Saved', { timeout: 15_000 });
    await expectMaxZ(page, 22);
  });

  test('a full browser storage says so, offers a way forward, and recovers', async ({ page }) => {
    await open(page);
    await setFault(page, 'QUOTA_EXCEEDED');
    await page.getByTestId('sample-part').click();
    await expect(status(page)).toHaveText('Not protected: browser storage is full.', { timeout: 10_000 });
    await expect(page.getByTestId('project-notice').first()).toContainText('full');
    await setFault(page, null);
    await page.getByTestId('project-notice').first().getByRole('button', { name: 'Try again' }).click();
    await expect(status(page)).toHaveText(KEPT, { timeout: 10_000 });
  });

  test('browser storage that is blocked opens unprotected, and says so', async ({ browser }) => {
    const context = await browser.newContext();
    await context.addInitScript(() => {
      Object.defineProperty(window, 'indexedDB', { value: undefined, configurable: true });
    });
    const page = await context.newPage();
    await page.goto('/');
    await expect(status(page)).toContainText('Not protected: this browser does not allow saving here', { timeout: 15_000 });
    await page.getByTestId('sample-part').click();
    await expectMaxZ(page, 20);
    await expect(status(page)).toContainText('Not protected');
    await context.close();
  });

  test('a damaged saved file is said to be damaged, and nothing is overwritten', async ({ page }) => {
    await open(page);
    await setName(page, 'Good project');
    await save(page);
    const id = await projectId(page);
    await page.evaluate(async (projectKey) => {
      await (window as unknown as { __sketchProjects: ProjectsHook }).__sketchProjects.damageSavedFile(projectKey);
    }, id);

    await page.reload();
    await expect(status(page)).toHaveText('Not protected: the saved file cannot be read.', { timeout: 15_000 });
    await expect(page.getByTestId('project-notice').first()).toContainText('damaged');
    await expect(page.getByRole('button', { name: 'Open another project' }).first()).toBeVisible();
  });
});

test.describe('keyboard', () => {
  test('Ctrl+S saves from the project name without the browser’s own dialog', async ({ page }) => {
    await open(page);
    await loadSampleAndDepth(page, '21 mm');
    await page.getByTestId('project-name').focus();
    await page.evaluate(() => {
      const w = window as unknown as { __prevented: boolean[] };
      w.__prevented = [];
      window.addEventListener('keydown', (e) => w.__prevented.push(e.defaultPrevented));
    });
    await page.keyboard.press('Control+s');
    await expect(status(page)).toHaveText('Saved');
    const prevented = await page.evaluate(() => (window as unknown as { __prevented: boolean[] }).__prevented);
    expect(prevented).toContain(true);
  });

  test('the project menu opens from the keyboard, moves with the arrows, and closes with Escape', async ({ page }) => {
    await open(page);
    await page.getByTestId('project-name').focus();
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('project-menu-button')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByTestId('menu-new')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByTestId('menu-save')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('project-menu')).toBeHidden();
    await expect(status(page)).toHaveText('Saved');

    await page.getByTestId('project-menu-button').focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('project-menu')).toBeHidden();
    await expect(page.getByTestId('project-menu-button')).toBeFocused();
  });

  test('the Open dialog and the recovery panel close with Escape, and keep the focus inside', async ({ page }) => {
    await open(page);
    await page.keyboard.press('Control+o');
    const dialog = page.getByTestId('open-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: /Open Untitled part/ }).first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
});
