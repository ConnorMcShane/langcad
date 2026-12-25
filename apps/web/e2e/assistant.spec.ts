// Assistant panel in Chromium, against the fake backend in ./support. No model runs and no provider is contacted.
// The one real-model run is at the end and runs only when CAD_ASSISTANT_REAL=1 is set and the real backend is up.

import { mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { FakeAssistantBackend, designTurns, dropMidReply, failOnce, noticeThenReply, replyWith, slowReply } from './support/fake-assistant-backend';

// A 1x1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

let backend: FakeAssistantBackend;
let problems: string[] = [];

/** Console errors and warnings, and uncaught page errors. Any of them fails the test. */
function watch(page: Page, allow: (text: string) => boolean = () => false): void {
  problems = [];
  page.on('console', (m) => {
    if (m.type() !== 'error' && m.type() !== 'warning') return;
    // The GPU driver reports readback stalls when Playwright captures screenshots. The viewport causes them, not the panel.
    if (/GL Driver Message .*Performance/.test(m.text())) return;
    if (!allow(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
}

async function openAssistant(page: Page, backendUrl?: string): Promise<void> {
  await page.addInitScript((url) => {
    if (url) (window as unknown as { __CAD_ASSISTANT_BACKEND__: string }).__CAD_ASSISTANT_BACKEND__ = url;
  }, backendUrl);
  await page.goto('/');
  await page.getByTestId('tab-assistant').click();
  await expect(page.getByTestId('assistant-panel')).toBeVisible();
}

async function startLocalModel(page: Page): Promise<void> {
  await expect(page.getByTestId('start-model')).toBeVisible();
  await page.getByTestId('start-model').click();
  await expect(page.getByTestId('model-ready')).toBeVisible();
}

async function send(page: Page, text: string): Promise<void> {
  await page.getByTestId('composer-input').fill(text);
  await page.getByTestId('send-message').click();
}

test.describe('assistant panel', () => {
  test.beforeEach(async () => {
    backend = await FakeAssistantBackend.start();
  });

  test.afterEach(async () => {
    await backend.close();
    expect(problems, 'console errors or warnings').toEqual([]);
  });

  test('in its own window: the conversation, the draft and the look go with it, and closing it brings them back', async ({ page }) => {
    watch(page);
    backend.turn = replyWith('First answer.');
    await openAssistant(page, backend.url);
    await startLocalModel(page);
    await send(page, 'One');
    await expect(page.getByTestId('assistant-panel')).toContainText('First answer.');
    await page.getByTestId('composer-input').fill('Two');
    const opened = page.waitForEvent('popup');
    await page.getByTestId('assistant-window-open').click();
    const win = await opened;
    await expect(win.getByTestId('assistant-panel')).toContainText('First answer.');
    await expect(win.getByTestId('composer-input')).toHaveValue('Two');
    await expect(page.getByTestId('assistant-panel')).toHaveCount(0);
    // The theme follows, and the panel has its styles.
    const ground = () => win.locator('.assistant-window').evaluate((e) => getComputedStyle(e).backgroundColor);
    const dark = await ground();
    await page.getByRole('button', { name: /Switch to light theme/ }).click();
    await expect.poll(ground).not.toBe(dark);
    await win.setViewportSize({ width: 460, height: 800 });
    await win.screenshot({ path: 'test-results/shots/own-window.png' });
    backend.turn = slowReply('Second answer that takes a while.');
    await win.getByTestId('send-message').click();
    await expect(win.getByTestId('assistant-panel')).toContainText('takes a while.');
    // It is closed while the reply runs: the reply goes on in the side panel.
    await win.close();
    await expect(page.getByTestId('assistant-panel')).toContainText('First answer.');
    await expect(page.getByTestId('assistant-panel')).toContainText('takes a while.');
    await page.getByTestId('stop-reply').click();
    await expect(page.getByTestId('send-message')).toBeVisible();

    const again = page.waitForEvent('popup');
    await page.getByTestId('assistant-window-open').click();
    const second = await again;
    await expect(second.getByTestId('assistant-panel')).toBeVisible();
    await page.getByRole('button', { name: /Show assistant and properties/ }).click();
    await expect(page.getByTestId('assistant-away')).toBeVisible();
    await page.getByTestId('assistant-window-dock').click();
    await expect(page.getByTestId('assistant-panel')).toContainText('First answer.');
    await expect.poll(() => second.isClosed()).toBe(true);
  });

  test('backend not running: says how to start it, and Try again connects once it runs', async ({ page }) => {
    const port = backend.port;
    await backend.close();
    watch(page, (t) => t.includes('ERR_CONNECTION_REFUSED'));
    await openAssistant(page, `http://127.0.0.1:${port}`);
    await expect(page.getByTestId('backend-down')).toBeVisible();
    await expect(page.getByTestId('backend-down')).toContainText('npm run dev:ai');
    await expect(page.getByTestId('composer-hint')).toContainText('not running');

    backend = await FakeAssistantBackend.start(port);
    await page.getByTestId('backend-retry').click();
    await expect(page.getByTestId('backend-down')).toHaveCount(0);
    await expect(page.getByTestId('start-model')).toBeVisible();
  });

  test('nothing starts or contacts a provider until the user starts the model', async ({ page }) => {
    watch(page);
    await openAssistant(page, backend.url);
    await expect(page.getByTestId('model-stopped')).toContainText('Qwen4 35B is not running');
    await expect(page.getByText('Describe a part')).toBeVisible();
    await expect(page.getByTestId('send-message')).toBeDisabled();
    const paths = backend.calls.map((c) => `${c.method} ${c.path}`);
    expect(paths).toEqual(expect.arrayContaining(['GET /api/health', 'GET /api/providers', 'GET /api/llama/status']));
    expect(paths.some((p) => p.startsWith('POST') || p.includes('/chat/'))).toBe(false);

    backend.startDelayMs = 1500;
    await page.getByTestId('start-model').click();
    await expect(page.getByTestId('model-loading')).toContainText('Loading Qwen4 35B');
    await expect(page.getByTestId('model-ready')).toBeVisible();
    expect(backend.callsTo('/api/llama/start')).toHaveLength(1);
    expect(backend.callsTo('/api/llama/start')[0]?.body).toEqual({ modelId: 'qwen4-35b' });
    expect(backend.callsTo('/api/chat/stream')).toHaveLength(0);
  });

  test('Enter sends a message and the reply streams into one message', async ({ page }) => {
    watch(page);
    backend.turn = replyWith('A fillet is a rounded inside corner.');
    await openAssistant(page, backend.url);
    await startLocalModel(page);

    await send(page, 'What is a fillet?');
    const reply = page.getByTestId('message-assistant');
    await expect(reply).toHaveAttribute('data-status', 'complete');
    await expect(reply).toContainText('A fillet is a rounded inside corner.');
    await expect(page.getByTestId('message-user')).toContainText('What is a fillet?');
    await expect(page.getByTestId('assistant-announcer')).toHaveText('Reply ready.');
    await expect(page.getByTestId('composer-input')).toHaveValue('');

    const stream = backend.callsTo('/api/chat/stream')[0]?.body as Record<string, unknown>;
    expect(stream.provider).toBe('llamacpp');
    expect(stream.model).toBe('qwen4-35b');
    expect(String(stream.system)).toContain('CAD language');
    // The tools read and write program text. There is none for a single shape or feature (ADR-019).
    expect(((stream as { tools?: { name: string }[] }).tools ?? []).map((t) => t.name)).toEqual(['read_model', 'write_model', 'edit_model', 'view_model', 'language_reference', 'find_part', 'printing_guide']);
    expect(JSON.stringify(stream)).not.toMatch(/api[_-]?key|authorization/i);
  });

  test('images can be pasted into the message box and dropped on the panel', async ({ page }) => {
    watch(page);
    backend.turn = replyWith('ok');
    await openAssistant(page, backend.url);
    await startLocalModel(page);
    const b64 = PNG.toString('base64');
    await page.getByTestId('composer-input').evaluate((el, data) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], 'pasted.png', { type: 'image/png' }));
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
    }, b64);
    await expect(page.locator('.assistant-chip-name')).toHaveText('pasted.png');
    await page.getByTestId('assistant-panel').evaluate((el, data) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], 'dropped.png', { type: 'image/png' }));
      el.dispatchEvent(new DragEvent('dragover', { dataTransfer: transfer, bubbles: true, cancelable: true }));
      el.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
    }, b64);
    await expect(page.locator('.assistant-chip-name')).toHaveCount(2);
    await expect(page.locator('.assistant-chip-name').nth(1)).toHaveText('dropped.png');
  });

  test('a part from a photo: asks for one size, lists the sizes that were not given, and lays the photo over the part', async ({ page }) => {
    watch(page);
    const program = 'model("Plate")\nparam width = 90 mm\nparam thickness = 6 mm\ns = sketch(on: XY) { outline = rect(center: (0, 0), size: (width, 60)) }\nplate = extrude(s, distance: thickness)\n';
    backend.turn = designTurns([{ tool: 'write_model', input: { program } }, { text: 'A plate.' }]);
    await openAssistant(page, backend.url);
    await startLocalModel(page);
    await page.getByTestId('attach-input').setInputFiles(join(process.cwd(), 'packages/benchmark/drawings/mounting-plate.png'));
    await page.getByTestId('composer-input').fill('Make this');
    await expect(page.getByTestId('composer-hint')).toContainText('write one that you know');
    await page.getByTestId('composer-input').fill('Make this, 90 mm wide');
    await expect(page.getByTestId('composer-hint')).toContainText('Enter to send');
    await page.getByTestId('send-message').click();

    const sizes = page.getByTestId('chosen-sizes');
    await expect(sizes.getByRole('textbox')).toHaveCount(1);
    await sizes.getByLabel('thickness').fill('8');
    await sizes.getByLabel('thickness').press('Enter');
    await expect(sizes.getByLabel('thickness')).toHaveValue('8 mm');

    await page.getByRole('button', { name: /Attached image/ }).click();
    const picture = page.getByTestId('picture-overlay');
    await expect(picture).toHaveCSS('opacity', '0.5');
    await page.getByLabel('How much of the picture shows').fill('20');
    await expect(picture).toHaveCSS('opacity', '0.2');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await page.getByRole('button', { name: 'Stop comparing' }).click();
    await expect(picture).toHaveCount(0);
  });

  test('offline: a cloud model says why it cannot send, and the banner clears when back online', async ({ page, context }) => {
    watch(page);
    backend.keys.anthropic = 'env';
    await openAssistant(page, backend.url);
    await page.getByTestId('model-picker').selectOption('anthropic|');
    await page.getByTestId('load-models').click();
    await expect(page.getByTestId('model-picker')).toHaveValue('anthropic|anthropic-model-a');
    await context.setOffline(true);
    await expect(page.getByRole('status').filter({ hasText: 'You are offline' })).toBeVisible();
    await context.setOffline(false);
    await expect(page.getByText('You are offline')).toHaveCount(0);
  });

  test('Shift+Enter starts a new line without sending', async ({ page }) => {
    watch(page);
    backend.turn = replyWith('ok');
    await openAssistant(page, backend.url);
    await startLocalModel(page);
    const input = page.getByTestId('composer-input');
    await input.fill('first line');
    await input.press('Shift+Enter');
    await input.pressSequentially('second line');
    await expect(input).toHaveValue('first line\nsecond line');
    expect(backend.callsTo('/api/chat/stream')).toHaveLength(0);
    await input.press('Enter');
    await expect(page.getByTestId('message-assistant')).toHaveAttribute('data-status', 'complete');
    const body = backend.callsTo('/api/chat/stream')[0]?.body as { messages: { content: { text?: string }[] }[] };
    expect(body.messages[0]?.content[0]?.text).toBe('first line\nsecond line');
  });

  test('Stop ends a streaming reply and keeps the words so far', async ({ page }) => {
    watch(page);
    backend.turn = slowReply('Filleting the');
    await openAssistant(page, backend.url);
    await startLocalModel(page);
    await send(page, 'long answer please');
    await expect(page.getByTestId('message-assistant')).toContainText('Filleting the');
    await page.getByTestId('stop-reply').click();
    const reply = page.getByTestId('message-assistant');
    await expect(reply).toHaveAttribute('data-status', 'stopped');
    await expect(reply).toContainText('Filleting the');
    await expect(page.getByTestId('send-message')).toBeVisible();
    await expect(page.getByTestId('assistant-announcer')).toHaveText('Reply stopped.');
    expect(backend.calls.some((c) => c.path.startsWith('/api/chat/cancel/'))).toBe(true);
  });

  test('a failed reply shows the error, and Try again sends it again', async ({ page }) => {
    watch(page);
    backend.turn = failOnce('rate_limited', 'Too many requests. Wait a moment.', true, replyWith('Second try works.'));
    await openAssistant(page, backend.url);
    await startLocalModel(page);
    await send(page, 'hello');
    await expect(page.getByTestId('reply-error')).toContainText('Too many requests');
    await expect(page.getByTestId('message-assistant')).toHaveAttribute('data-status', 'failed');
    await expect(page.getByTestId('assistant-announcer')).toHaveText('Reply failed.');

    await page.getByTestId('retry-reply').click();
    await expect(page.getByTestId('message-assistant')).toHaveAttribute('data-status', 'complete');
    await expect(page.getByTestId('message-assistant')).toContainText('Second try works.');
    expect(page.getByTestId('reply-error')).toHaveCount(0);
    expect(backend.callsTo('/api/chat/stream')).toHaveLength(2);
  });

  test('a stream that ends early is a retryable failure', async ({ page }) => {
    // Chrome logs the cut connection itself. That is the fault being tested, not a page error.
    watch(page, (t) => t.includes('ERR_INCOMPLETE_CHUNKED_ENCODING'));
    backend.turn = dropMidReply();
    await openAssistant(page, backend.url);
    await startLocalModel(page);
    await send(page, 'hello');
    await expect(page.getByTestId('reply-error')).toContainText('ended before the reply finished');
    backend.turn = replyWith('Back again.');
    await page.getByTestId('retry-reply').click();
    await expect(page.getByTestId('message-assistant')).toContainText('Back again.');
  });

  test('a cloud model without a key explains where the key goes, and never asks for one', async ({ page }) => {
    watch(page);
    await openAssistant(page, backend.url);
    await page.getByTestId('model-picker').selectOption('anthropic|');
    await expect(page.getByTestId('no-key')).toContainText('ANTHROPIC_API_KEY');
    await expect(page.getByTestId('cloud-note')).toContainText('Messages leave this Mac');
    await expect(page.getByTestId('cloud-note')).toContainText('charged');
    await expect(page.getByTestId('privacy-badge')).toHaveAttribute(
      'title',
      'Your projects are kept on this computer. When you use the assistant, your messages, your images, and the text and pictures of the open model go to Anthropic.',
    );
    await expect(page.locator('input[type=password]')).toHaveCount(0);
    await expect(page.getByTestId('send-message')).toBeDisabled();
    expect(backend.calls.some((c) => c.path.includes('/models') && c.path.includes('anthropic'))).toBe(false);
  });

  test('with a key on the backend, a cloud model shows the warning and sends through the backend', async ({ page }) => {
    watch(page);
    backend.keys.anthropic = 'env';
    backend.turn = replyWith('Cloud says hi.');
    await openAssistant(page, backend.url);
    await page.getByTestId('model-picker').selectOption('anthropic|');
    await expect(page.getByTestId('cloud-note')).toBeVisible();
    expect(backend.calls.some((c) => c.path.includes('/models') && c.path.includes('anthropic'))).toBe(false);
    await page.getByTestId('load-models').click();
    await expect(page.getByTestId('model-picker')).toHaveValue('anthropic|anthropic-model-a');
    await send(page, 'hello cloud');
    await expect(page.getByTestId('message-assistant')).toContainText('Cloud says hi.');
    expect((backend.callsTo('/api/chat/stream')[0]?.body as { provider: string }).provider).toBe('anthropic');
  });

  test('Markdown from the model is shown safely: no HTML, no unsafe links', async ({ page }) => {
    watch(page);
    backend.turn = replyWith(
      '**Bold claim** with `code`.\n\n- item <img src=x onerror="window.__pwned=1">\n\n[bad](javascript:alert(1)) and [good](https://example.com/)',
    );
    await openAssistant(page, backend.url);
    await startLocalModel(page);
    await send(page, 'markdown please');
    const reply = page.getByTestId('message-assistant');
    await expect(reply).toHaveAttribute('data-status', 'complete');
    await expect(reply.locator('strong')).toHaveText('Bold claim');
    await expect(reply.locator('code').first()).toHaveText('code');
    await expect(reply.locator('img')).toHaveCount(0);
    await expect(reply.locator('a[href^="javascript"]')).toHaveCount(0);
    await expect(reply.locator('a[href="https://example.com/"]')).toHaveCount(1);
    await expect(reply.locator('li')).toContainText('<img src=x');
    expect(await page.evaluate(() => (window as unknown as { __pwned?: unknown }).__pwned)).toBeUndefined();
  });

  test('a reply with a notice and an unknown event still completes', async ({ page }) => {
    watch(page);
    backend.turn = noticeThenReply('Still fine.');
    await openAssistant(page, backend.url);
    await startLocalModel(page);
    await send(page, 'hi');
    const reply = page.getByTestId('message-assistant');
    await expect(reply).toHaveAttribute('data-status', 'complete');
    await expect(reply).toContainText('Still fine.');
    await expect(reply).toContainText('temperature is not supported by this model');
    await expect(page.getByTestId('reply-error')).toHaveCount(0);
  });

  test('images attach by button, and are refused when too large or not images', async ({ page }) => {
    watch(page);
    backend.turn = replyWith('I see a tiny image.');
    await openAssistant(page, backend.url);
    await startLocalModel(page);
    const input = page.getByTestId('attach-input');

    await input.setInputFiles({ name: 'huge.png', mimeType: 'image/png', buffer: Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]) });
    await expect(page.getByTestId('composer-hint')).toContainText('huge.png is 5.0 MB');
    await input.setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
    await expect(page.getByTestId('composer-hint')).toContainText('notes.txt is not a PNG, JPEG, WebP or GIF image, or a PDF.');

    await input.setInputFiles({ name: 'part.png', mimeType: 'image/png', buffer: PNG });
    await expect(page.locator('.assistant-chip-name')).toHaveText('part.png');
    await send(page, 'what is this?');
    await expect(page.getByTestId('message-user').locator('img')).toHaveAttribute('alt', 'Attached image: part.png');
    const body = backend.callsTo('/api/chat/stream')[0]?.body as { messages: { content: { type: string }[] }[] };
    expect(body.messages[0]?.content[0]?.type).toBe('image');
    expect(body.messages[0]?.content[1]?.type).toBe('text');
  });

  test('a PDF attaches as pictures: a short one at once, from a long one the chosen pages', async ({ page, context }) => {
    watch(page);
    backend.turn = replyWith('A plate.');
    // A real PDF, printed by the browser from a drawing sheet, and one with a page of text for each number.
    const printer = await context.newPage();
    const drawing = (await readFile(join(process.cwd(), 'packages/benchmark/drawings/mounting-plate.png'))).toString('base64');
    await printer.setContent(`<img src="data:image/png;base64,${drawing}" style="max-width:100%;max-height:90vh">`);
    const sheet = await printer.pdf({ format: 'A4', landscape: true });
    await printer.setContent(Array.from({ length: 9 }, (_, i) => `<h1 style="break-after:${i < 8 ? 'page' : 'auto'}">Page ${i + 1}</h1>`).join(''));
    const long = await printer.pdf({ format: 'A4' });
    await printer.close();

    await openAssistant(page, backend.url);
    await startLocalModel(page);
    const input = page.getByTestId('attach-input');
    await input.setInputFiles({ name: 'plate.pdf', mimeType: 'application/pdf', buffer: sheet });
    await expect(page.locator('.assistant-chip-name')).toHaveText('plate.pdf');
    // The page is drawn, not blank: much of the sheet is white, and some of it is ink.
    const ink = await page.locator('.assistant-chip-thumb').evaluate(async (img: HTMLImageElement) => {
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      let dark = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i]! < 128) dark++;
      return { side: Math.max(c.width, c.height), dark };
    });
    expect(ink.side).toBe(2000);
    expect(ink.dark).toBeGreaterThan(2000);

    await input.setInputFiles({ name: 'data sheet.pdf', mimeType: 'application/pdf', buffer: long });
    const picker = page.getByTestId('pdf-picker');
    await expect(picker).toContainText('has 9 pages');
    await expect(picker).toContainText('up to 3');
    await expect(page.getByTestId('pdf-page-1').locator('img')).toBeVisible();
    await page.getByTestId('pdf-page-9').click();
    await page.getByTestId('pdf-page-2').click();
    await page.getByTestId('pdf-attach').click();
    await expect(picker).toHaveCount(0);
    await expect(page.locator('.assistant-chip-name')).toHaveText(['plate.pdf', 'data sheet.pdf, page 2', 'data sheet.pdf, page 9']);

    await input.setInputFiles({ name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a pdf') });
    await expect(page.getByTestId('composer-hint')).toContainText('broken.pdf cannot be read as a PDF');

    await send(page, 'make this plate');
    await expect(page.getByTestId('message-user').locator('img')).toHaveCount(3);
    const body = backend.callsTo('/api/chat/stream')[0]?.body as { messages: { content: { type: string; source?: { mediaType: string } }[] }[] };
    expect(body.messages[0]?.content.map((c) => c.source?.mediaType ?? c.type)).toEqual(['image/png', 'image/png', 'image/png', 'text']);
  });

  test('the panel fits a narrow width without horizontal overflow', async ({ page }) => {
    watch(page);
    await page.addInitScript(() => {
      window.localStorage.setItem(
        'sketch-studio-3d.workspace.v1',
        JSON.stringify({ state: { rightPanel: { width: 200, collapsed: false, tab: 'assistant' } }, version: 1 }),
      );
    });
    backend.turn = replyWith('A reasonably long reply that has to wrap inside a narrow column without pushing the composer off the edge.');
    await page.addInitScript((url) => {
      (window as unknown as { __CAD_ASSISTANT_BACKEND__: string }).__CAD_ASSISTANT_BACKEND__ = url;
    }, backend.url);
    await page.goto('/');
    await expect(page.getByTestId('assistant-panel')).toBeVisible();
    await startLocalModel(page);
    await send(page, 'a-verylongwordwithoutanyspacesthatmustwrapinthepanelwithoutscrolling');
    await expect(page.getByTestId('message-assistant')).toHaveAttribute('data-status', 'complete');
    const overflow = await page.evaluate(() => {
      const root = document.querySelector('[data-testid="assistant-panel"]') as HTMLElement;
      return root.scrollWidth - root.clientWidth;
    });
    expect(overflow).toBeLessThanOrEqual(1);
    await expect(page.getByTestId('send-message')).toBeInViewport();
  });

  test('the controls have names, and new replies are announced once, not per token', async ({ page }) => {
    watch(page);
    backend.turn = replyWith('One two three four five six.');
    await openAssistant(page, backend.url);
    await startLocalModel(page);
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send message' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Attach a picture or a PDF/ })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Model' })).toBeVisible();
    await expect(page.getByTestId('transcript')).not.toHaveAttribute('aria-live', /.*/);
    await send(page, 'count');
    await expect(page.getByTestId('assistant-announcer')).toHaveText('Reply ready.');
  });

  for (const theme of ['dark', 'light'] as const) {
    test(`captures the panel in the ${theme} theme`, async ({ page }) => {
      watch(page);
      backend.turn = replyWith('I do not know how to fillet an edge in this version. It cannot do that yet.');
      await openAssistant(page, backend.url);
      await startLocalModel(page);
      await send(page, 'How do I fillet an edge?');
      await expect(page.getByTestId('message-assistant')).toHaveAttribute('data-status', 'complete');
      const current = await page.locator('html').getAttribute('data-theme');
      if (current !== theme) await page.getByTestId('theme-toggle').click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const dir = process.env.ASSISTANT_SHOTS ?? 'test-results/assistant-shots';
      mkdirSync(dir, { recursive: true });
      await page.locator('.panel-right').screenshot({ path: join(dir, `assistant-${theme}.png`) });
    });
  }
});

// Review fixes: hostile output, error boundaries, the sharing choice, dropped connections, a locked Keychain, contrast.
const FAULT = '[[assistant-test-fault]]';
const EXPECTED_FAULT_LOGS = /test fault|assistant render failed|above error occurred|error boundary|Uncaught Error|Consider adding/;

test.describe('assistant review fixes', () => {
  test.beforeEach(async () => {
    backend = await FakeAssistantBackend.start();
  });

  test.afterEach(async () => {
    await backend.close();
    expect(problems, 'console errors or warnings').toEqual([]);
  });

  test('1,500 nested quote markers in a reply render as text and do not crash the panel', async ({ page }) => {
    watch(page);
    backend.turn = replyWith(`${'>'.repeat(1500)} deep text after the markers`);
    await openAssistant(page, backend.url);
    await startLocalModel(page);
    await send(page, 'nest');
    const reply = page.getByTestId('message-assistant');
    await expect(reply).toHaveAttribute('data-status', 'complete');
    await expect(reply).toContainText('deep text after the markers');
    await expect(page.getByTestId('assistant-failed')).toHaveCount(0);
  });

  test('a message that fails to render is shown as plain text, and the rest of the assistant keeps working', async ({ page }) => {
    watch(page, (t) => EXPECTED_FAULT_LOGS.test(t));
    // The fault marker is in the reply, not the composer: a composer fault would take the whole panel down, which is tested separately.
    backend.turn = replyWith(`${FAULT} keep this text`);
    await openAssistant(page, backend.url);
    await startLocalModel(page);
    await send(page, 'question');
    await expect(page.getByTestId('message-plain')).toContainText('keep this text');
    await expect(page.getByTestId('assistant-failed')).toHaveCount(0);
    backend.turn = replyWith('Still working.');
    await send(page, 'next question');
    await expect(page.getByTestId('message-assistant').last()).toContainText('Still working.');
    await expect(page.getByTestId('assistant-failed')).toHaveCount(0);
  });

  test('a failure in the panel shows a reset screen, and reset clears the draft and the conversation without touching the workspace', async ({ page }) => {
    watch(page, (t) => EXPECTED_FAULT_LOGS.test(t));
    await openAssistant(page, backend.url);
    await page.getByTestId('composer-input').fill(`${FAULT} draft`);
    await expect(page.getByTestId('assistant-failed')).toBeVisible();
    await expect(page.locator('.viewport-empty, canvas').first()).toBeVisible();
    await page.getByTestId('assistant-reset').click();
    await expect(page.getByTestId('assistant-panel')).toBeVisible();
    await expect(page.getByTestId('composer-input')).toHaveValue('');
  });

  test('a cloud company receives only what was written for it, and earlier messages go only after the user includes them', async ({ page }) => {
    watch(page);
    backend.keys.anthropic = 'env';
    backend.turn = replyWith('Answer.');
    await openAssistant(page, backend.url);
    await startLocalModel(page);
    await send(page, 'local secret note');
    await expect(page.getByTestId('message-assistant')).toHaveAttribute('data-status', 'complete');

    await page.getByTestId('model-picker').selectOption('anthropic|');
    await expect(page.getByTestId('share-status')).toContainText('2 messages from this conversation');
    // The earlier question and its reply are both marked.
    await expect(page.getByTestId('not-shared')).toHaveCount(2);
    await expect(page.getByTestId('not-shared').first()).toContainText('Not shared with Anthropic');
    await page.getByTestId('load-models').click();
    await expect(page.getByTestId('model-picker')).toHaveValue('anthropic|anthropic-model-a');

    await send(page, 'cloud question');
    await expect(page.getByTestId('message-assistant').last()).toHaveAttribute('data-status', 'complete');
    const first = backend.callsTo('/api/chat/stream').at(-1)?.body as { provider: string; messages: unknown };
    expect(first.provider).toBe('anthropic');
    expect(JSON.stringify(first.messages)).not.toContain('local secret note');
    expect(JSON.stringify(first.messages)).toContain('cloud question');

    await page.getByTestId('include-earlier').click();
    await send(page, 'after including');
    await expect(page.getByTestId('message-assistant').last()).toHaveAttribute('data-status', 'complete');
    const second = backend.callsTo('/api/chat/stream').at(-1)?.body as { provider: string; messages: unknown };
    expect(second.provider).toBe('anthropic');
    expect(JSON.stringify(second.messages)).toContain('local secret note');
  });

  test('a connection that drops mid-reply shows the backend-down state when the backend no longer answers', async ({ page }) => {
    // The drop itself is logged by the browser as a failed or incomplete response, which is the point of the test.
    watch(page, (t) => /ERR_FAILED|ERR_INCOMPLETE_CHUNKED|Failed to load resource/.test(t));
    backend.turn = dropMidReply();
    await openAssistant(page, backend.url);
    await startLocalModel(page);
    // The health check fails, as it would if the backend had stopped.
    await page.route('**/api/health', (route) => route.abort());
    await send(page, 'will drop');
    await expect(page.getByTestId('backend-down')).toBeVisible();
  });

  test('a locked Keychain is reported as locked, not as a missing key', async ({ page }) => {
    watch(page);
    backend.keys.anthropic = 'unavailable';
    await openAssistant(page, backend.url);
    await page.getByTestId('model-picker').selectOption('anthropic|');
    await expect(page.getByTestId('keychain-locked')).toContainText('could not be read');
    await expect(page.getByTestId('keychain-locked')).toContainText('not the same as having no key');
    await expect(page.getByTestId('no-key')).toHaveCount(0);
  });

  for (const theme of ['dark', 'light'] as const) {
    test(`hint text meets 4.5 to 1 contrast in the ${theme} theme`, async ({ page }) => {
      watch(page);
      await openAssistant(page, backend.url);
      const current = await page.locator('html').getAttribute('data-theme');
      if (current !== theme) await page.getByTestId('theme-toggle').click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const ratios = await page.evaluate(() => {
        const parse = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
        const lum = (rgb: number[]) => {
          const f = (v: number) => {
            const x = v / 255;
            return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * f(rgb[0] ?? 0) + 0.7152 * f(rgb[1] ?? 0) + 0.0722 * f(rgb[2] ?? 0);
        };
        const out: number[] = [];
        for (const el of Array.from(document.querySelectorAll<HTMLElement>('.assistant .assistant-hint'))) {
          const fg = parse(getComputedStyle(el).color);
          let node: HTMLElement | null = el;
          let bg: number[] = [255, 255, 255];
          while (node) {
            const p = parse(getComputedStyle(node).backgroundColor);
            if (p.length >= 3 && (p.length === 3 || (p[3] ?? 1) > 0)) {
              bg = p.slice(0, 3);
              break;
            }
            node = node.parentElement;
          }
          const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a) as [number, number];
          out.push((hi + 0.05) / (lo + 0.05));
        }
        return out;
      });
      expect(ratios.length).toBeGreaterThan(0);
      for (const r of ratios) expect(r).toBeGreaterThanOrEqual(4.5);
    });
  }
});

test.describe('assistant draft confirmation and the standing line', () => {
  test.beforeEach(async () => {
    backend = await FakeAssistantBackend.start();
  });

  test.afterEach(async () => {
    await backend.close();
    expect(problems, 'console errors or warnings').toEqual([]);
  });

  test('a draft typed on this Mac asks before it goes to a cloud company; cancel keeps it and nothing is posted', async ({ page }) => {
    watch(page);
    backend.keys.anthropic = 'env';
    backend.turn = replyWith('Cloud answer.');
    await openAssistant(page, backend.url);
    await startLocalModel(page);
    await page.getByTestId('composer-input').fill('typed on this Mac');
    await page.getByTestId('model-picker').selectOption('anthropic|');
    await page.getByTestId('load-models').click();
    await expect(page.getByTestId('model-picker')).toHaveValue('anthropic|anthropic-model-a');

    await page.getByTestId('send-message').click();
    await expect(page.getByTestId('send-confirm')).toContainText('You wrote this while using the model on this Mac. Send it to Anthropic?');
    expect(backend.callsTo('/api/chat/stream').filter((c) => (c.body as { provider: string }).provider === 'anthropic')).toHaveLength(0);

    await page.getByTestId('cancel-send').click();
    await expect(page.getByTestId('send-confirm')).toHaveCount(0);
    await expect(page.getByTestId('composer-input')).toHaveValue('typed on this Mac');
    expect(backend.callsTo('/api/chat/stream')).toHaveLength(0);

    await page.getByTestId('send-message').click();
    await page.getByTestId('confirm-send').click();
    await expect(page.getByTestId('message-assistant').last()).toHaveAttribute('data-status', 'complete');
    const body = backend.callsTo('/api/chat/stream').at(-1)?.body as { provider: string; messages: unknown };
    expect(body.provider).toBe('anthropic');
    expect(JSON.stringify(body.messages)).toContain('typed on this Mac');
  });

  test('after a send to a company, switching back to this Mac says so, and stopping the inclusion works from there', async ({ page }) => {
    watch(page);
    backend.keys.anthropic = 'env';
    backend.turn = replyWith('Ok.');
    await openAssistant(page, backend.url);
    await startLocalModel(page);
    await send(page, 'local note');
    await expect(page.getByTestId('message-assistant')).toHaveAttribute('data-status', 'complete');
    await expect(page.getByTestId('local-note')).toContainText('New messages stay on this Mac.');
    await expect(page.getByTestId('sent-status')).toHaveCount(0);

    await page.getByTestId('model-picker').selectOption('anthropic|');
    await page.getByTestId('load-models').click();
    await send(page, 'cloud question');
    await expect(page.getByTestId('message-assistant').last()).toHaveAttribute('data-status', 'complete');

    // The cloud question was written for Anthropic, so it counts as sent to it, even after the model is back on this Mac.
    await page.getByTestId('model-picker').selectOption('llamacpp|qwen4-35b');
    await expect(page.getByTestId('local-note')).toContainText('New messages stay on this Mac.');
    await expect(page.getByTestId('sent-status')).toContainText('Earlier messages were sent to Anthropic.');
    await expect(page.getByTestId('included-status')).toHaveCount(0);

    // Include the local note for Anthropic, switch back here, and stop from this Mac.
    await page.getByTestId('model-picker').selectOption('anthropic|anthropic-model-a');
    await page.getByTestId('include-earlier').click();
    await page.getByTestId('model-picker').selectOption('llamacpp|qwen4-35b');
    await expect(page.getByTestId('included-status')).toContainText('Earlier messages are included in what Anthropic receives.');
    await expect(page.getByTestId('local-note')).toContainText('Stopping affects future messages only');
    await page.getByTestId('stop-including').click();
    await expect(page.getByTestId('included-status')).toHaveCount(0);

    await page.getByTestId('model-picker').selectOption('anthropic|anthropic-model-a');
    // The local message and its reply are held back again.
    await expect(page.getByTestId('share-status')).toContainText('2 messages');
    await expect(page.getByTestId('share-status')).toContainText('stay on this Mac');
  });

  test('after earlier messages are included, a standing line says so and a button stops it', async ({ page }) => {
    watch(page);
    backend.keys.anthropic = 'env';
    backend.turn = replyWith('Ok.');
    await openAssistant(page, backend.url);
    await startLocalModel(page);
    await send(page, 'earlier on this Mac');
    await expect(page.getByTestId('message-assistant')).toHaveAttribute('data-status', 'complete');
    await page.getByTestId('model-picker').selectOption('anthropic|');
    await page.getByTestId('load-models').click();
    await page.getByTestId('include-earlier').click();
    await expect(page.getByTestId('included-status')).toContainText('2 earlier messages are included in what Anthropic receives');
    await page.getByTestId('stop-including').click();
    await expect(page.getByTestId('included-status')).toHaveCount(0);
    await expect(page.getByTestId('share-status')).toBeVisible();
  });
});

// One real run through the real backend and the default local model, for a human check. It is skipped unless asked for, because it loads
// a multi-gigabyte model. The real backend must allow this origin (its config lists 5173 only).
test.describe('real local model', () => {
  test.skip(process.env.CAD_ASSISTANT_REAL !== '1', 'set CAD_ASSISTANT_REAL=1 with the real backend running');

  test('starts the default model, answers one message, and stops it', async ({ page }, testInfo) => {
    test.setTimeout(420_000);
    watch(page);
    await openAssistant(page);
    await expect(page.getByTestId('model-stopped').or(page.getByTestId('model-ready'))).toBeVisible({ timeout: 20_000 });
    try {
      if (await page.getByTestId('start-model').isVisible()) {
        await page.getByTestId('start-model').click();
      }
      await expect(page.getByTestId('model-ready')).toBeVisible({ timeout: 300_000 });
      await send(page, 'How do I fillet an edge?');
      await expect(page.getByTestId('message-assistant')).toHaveAttribute('data-status', 'complete', { timeout: 240_000 });
      const text = await page.getByTestId('message-assistant').innerText();
      // The reply is attached to the test report so it can be read after the run.
      await testInfo.attach('real-reply.txt', { body: text, contentType: 'text/plain' });
      const dir = process.env.ASSISTANT_SHOTS ?? 'test-results/assistant-shots';
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'real-reply.txt'), text);
      expect(text.trim().length).toBeGreaterThan(5);
    } finally {
      // Always stop the model, even when a step above failed.
      if (await page.getByTestId('stop-model').isVisible()) {
        await page.getByTestId('stop-model').click();
        await expect(page.getByTestId('model-stopped')).toBeVisible({ timeout: 60_000 });
      }
    }
    expect(problems, 'console errors or warnings').toEqual([]);
  });
});
