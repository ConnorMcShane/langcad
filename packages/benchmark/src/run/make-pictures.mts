// Makes the pictures of the photo and sketch tasks: photos as rendered scenes, sketches with a shaky pen on paper. Run it again after
// a change to a scene; the PNG files are what the models get. The random numbers are fixed, so a picture comes out the same.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { SCENES } from '../scenes';
import { SKETCHES } from '../sketches';

const here = dirname(fileURLToPath(import.meta.url));
const dir = join(here, '../../drawings');
const three = join(here, '../../../../node_modules/three');
const only = process.argv.slice(2);
const wanted = (name: string): boolean => only.length === 0 || only.includes(name);

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
page.on('pageerror', (e) => console.error(e.message));
await page.route('http://pictures.localhost/**', (route) => {
  const path = new URL(route.request().url()).pathname;
  if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body style="margin:0"><script type="importmap">{"imports":{"three":"/build/three.module.js"}}</script></body>' });
  return route.fulfill({ contentType: 'text/javascript', body: readFileSync(join(three, path), 'utf8') });
});
for (const [name, code] of Object.entries(SCENES)) {
  if (!wanted(name)) continue;
  await page.goto('http://pictures.localhost/');
  await page.addScriptTag({ type: 'module', content: `${code}\nwindow.ready = true;` });
  await page.waitForFunction('window.ready === true', undefined, { timeout: 60_000 });
  writeFileSync(join(dir, `${name}.png`), await page.screenshot());
  console.log(`${name}.png`);
}
for (const [name, draw] of Object.entries(SKETCHES)) {
  if (!wanted(name)) continue;
  await page.setContent(`<body style="margin:0;background:#8a7a66">${draw()}</body>`);
  writeFileSync(join(dir, `${name}.png`), await page.screenshot());
  console.log(`${name}.png`);
}
await browser.close();
