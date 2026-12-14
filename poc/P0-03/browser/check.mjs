// P0-03 browser check: serve the built app with Vite preview, open it in a real Chrome with
// playwright-core, and read the worker's report from the page.
// Uses the locally installed Google Chrome (CHROME_PATH overrides). Nothing is published.
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const chromePath =
  process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!existsSync(chromePath)) {
  console.log(JSON.stringify({ skipped: true, reason: `no Chrome at ${chromePath}` }));
  process.exit(0);
}

const server = await preview({ root, preview: { port: 4173, strictPort: true, host: '127.0.0.1' } });
const url = 'http://127.0.0.1:4173/';
const browser = await chromium.launch({ executablePath: chromePath, headless: true });
const consoleLines = [];
try {
  const page = await browser.newPage();
  page.on('console', (m) => consoleLines.push(`${m.type()}: ${m.text()}`.slice(0, 300)));
  page.on('pageerror', (e) => consoleLines.push(`pageerror: ${String(e).slice(0, 300)}`));
  await page.goto(url);
  await page.waitForFunction(() => window.__P03_REPORT__ !== undefined, null, { timeout: 120000 });
  const report = await page.evaluate(() => window.__P03_REPORT__);
  const ua = await page.evaluate(() => navigator.userAgent);
  console.log(JSON.stringify({ url, userAgent: ua, report, consoleLines: consoleLines.slice(0, 20) }, null, 1));
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
