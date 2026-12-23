// Writes report.html into the folder of a run.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRODUCT_NAME } from '@cad/config';
import { reportHtml } from '../report-html';
import type { Run } from '../types';
import { drawing, folder, REFERENCES, ROOT } from './store';

const inline = (data: Buffer): string => `data:image/png;base64,${data.toString('base64')}`;
const file = (path: string): string | undefined => (existsSync(path) ? inline(readFileSync(path)) : undefined);

export function writeReport(run: Run): string {
  const css = [join(ROOT, 'apps/web/src/styles/tokens.css'), join(ROOT, 'packages/benchmark/src/view/bench.css')].map((p) => readFileSync(p, 'utf8')).join('\n');
  const html = reportHtml(run, {
    css,
    product: PRODUCT_NAME,
    assets: {
      picture: (id, name) => file(join(folder(id), name)),
      reference: (hash) => file(join(REFERENCES, `${hash}.png`)),
      drawing: (name) => inline(drawing(name)),
    },
  });
  const path = join(folder(run.id), 'report.html');
  writeFileSync(path, html);
  return path;
}
