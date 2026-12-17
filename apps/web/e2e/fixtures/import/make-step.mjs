// Writes two-parts-inches.step: a 2 x 1 x 0.5 inch block named Block (red) and a 0.25 inch pin named Pin (blue), in
// inches, written by OCCT's XCAF writer. Run from the repo root: node apps/web/e2e/fixtures/import/make-step.mjs
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { OcctKernel } from 'occt-wasm';

const k = await OcctKernel.init();
const doc = k.createXCAFDocument();
doc.addShape(k.makeBox(50.8, 25.4, 12.7), { name: 'Block', color: [1, 0, 0] });
doc.addShape(k.translate(k.makeBox(6.35, 6.35, 6.35), 76.2, 0, 0), { name: 'Pin', color: [0, 0, 1] });
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'two-parts-inches.step'), doc.exportSTEP({ unit: 'inch' }));
console.log('written');
