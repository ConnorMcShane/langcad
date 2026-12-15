// Assistant panel in Chromium, against the fake backend in ./support. No model runs and no provider is contacted.
// The one real-model run is at the end and runs only when CAD_ASSISTANT_REAL=1 is set and the real backend is up.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { FakeAssistantBackend, dropMidReply, failOnce, noticeThenReply, replyWith, slowReply } from './support/fake-assistant-backend';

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
    await expect(page.getByTestId('model-stopped')).toContainText('Gemma 4 E4B is not running');
    await expect(page.getByText('Ask a general CAD question')).toBeVisible();
    await expect(page.getByTestId('send-message')).toBeDisabled();
    const paths = backend.calls.map((c) => `${c.method} ${c.path}`);
    expect(paths).toEqual(expect.arrayContaining(['GET /api/health', 'GET /api/providers', 'GET /api/llama/status']));
    expect(paths.some((p) => p.startsWith('POST') || p.includes('/chat/'))).toBe(false);

    backend.startDelayMs = 1500;
    await page.getByTestId('start-model').click();
    await expect(page.getByTestId('model-loading')).toContainText('Loading Gemma 4 E4B');
    await expect(page.getByTestId('model-ready')).toBeVisible();
    expect(backend.callsTo('/api/llama/start')).toHaveLength(1);
    expect(backend.callsTo('/api/llama/start')[0]?.body).toEqual({ modelId: 'gemma-4-e4b' });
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
    expect(stream.model).toBe('gemma-4-e4b');
    expect(String(stream.system)).toContain('cannot see');
    expect(stream).not.toHaveProperty('tools');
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

  test('offline: a cloud model says why it cannot send, and the banner clears when back online', async ({ page, context }) => {
    watch(page);
    backend.keys.anthropic = 'env';
    await openAssistant(page, backend.url);
    await page.getByTestId('model-picker').selectOption('anthropic|');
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
    await expect(page.getByTestId('composer-hint')).toContainText('notes.txt is not a PNG, JPEG, WebP or GIF image.');

    await input.setInputFiles({ name: 'part.png', mimeType: 'image/png', buffer: PNG });
    await expect(page.locator('.assistant-chip-name')).toHaveText('part.png');
    await send(page, 'what is this?');
    await expect(page.getByTestId('message-user').locator('img')).toHaveAttribute('alt', 'Attached image: part.png');
    const body = backend.callsTo('/api/chat/stream')[0]?.body as { messages: { content: { type: string }[] }[] };
    expect(body.messages[0]?.content[0]?.type).toBe('image');
    expect(body.messages[0]?.content[1]?.type).toBe('text');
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
    await expect(page.getByRole('button', { name: /Attach image/ })).toBeVisible();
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

// One real run through the real backend and Gemma, for a human check. It is skipped unless asked for, because it loads
// a multi-gigabyte model. The real backend must allow this origin (its config lists 5173 only).
test.describe('real local model', () => {
  test.skip(process.env.CAD_ASSISTANT_REAL !== '1', 'set CAD_ASSISTANT_REAL=1 with the real backend running');

  test('starts Gemma, answers one message, and stops it', async ({ page }, testInfo) => {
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
