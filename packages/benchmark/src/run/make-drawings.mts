// Turns the SVG drawings into PNG files, with the browser the end-to-end tests already use.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { DRAWINGS } from '../drawings';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../../drawings');
mkdirSync(dir, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, draw] of Object.entries(DRAWINGS)) {
  const svg = draw();
  const [, w, h] = /width="(\d+)" height="(\d+)"/.exec(svg)!;
  await page.setViewportSize({ width: Number(w), height: Number(h) });
  await page.setContent(`<body style="margin:0">${svg.replace('<svg ', '<svg style="display:block" ')}</body>`);
  writeFileSync(join(dir, `${name}.png`), await page.screenshot());
  console.log(`${name}.png`);
}
await browser.close();
