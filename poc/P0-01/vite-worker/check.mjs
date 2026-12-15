// Headless Chrome check for the Vite module-worker PoC.
// Usage: node check.mjs <baseUrl>   (start `npx vite preview --port 5192` first, or `npm run dev`)
// Uses the locally installed Google Chrome (channel 'chrome'); no browser download.
import { chromium } from 'playwright-core';

const base = process.argv[2] ?? 'http://localhost:5192/';
const modes = ['default', 'vite-url'];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const summary = {};
try {
  for (const mode of modes) {
    const page = await browser.newPage();
    const consoleErrors = [];
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300)); });
    page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${String(e).slice(0, 300)}`));
    const badResponses = [];
    page.on('response', (r) => { if (r.status() >= 400) badResponses.push(`${r.status()} ${r.url()}`); });
    await page.goto(`${base}?wasm=${mode}`);
    await page.waitForFunction(() => window.__result !== undefined, null, { timeout: 60000 });
    const result = await page.evaluate(() => window.__result);
    const coi = await page.evaluate(() => ({ crossOriginIsolated: self.crossOriginIsolated === true }));
    summary[mode] = { ...result, pageCrossOriginIsolated: coi.crossOriginIsolated, consoleErrors, badResponses };
    await page.close();
  }
} finally {
  await browser.close();
}
console.log(JSON.stringify(summary, null, 2));
const ok = modes.every((m) => summary[m].ok);
console.log(ok ? 'ALL MODES PASS' : 'SOME MODES FAILED');
process.exitCode = ok ? 0 : 1;
