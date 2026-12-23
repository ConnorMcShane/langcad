/** @jsxRuntime automatic */
/** @jsxImportSource react */
// The report of one run as one HTML file, with its pictures inside, so it can be kept or sent on its own.

import { renderToStaticMarkup } from 'react-dom/server';
import type { Run } from './types';
import { RunView } from './view/RunView';
import { when, type Assets } from './view/ui';

export function reportHtml(run: Run, o: { readonly assets: Assets; readonly css: string; readonly product: string }): string {
  const body = renderToStaticMarkup(
    <main className="b-page">
      <header className="b-header">
        <div>
          <p className="b-brand">{o.product} · Benchmark report</p>
          <h1>{run.model.label}</h1>
          <p className="b-soft">{`${when(run.startedAt)}${run.note ? ` · ${run.note}` : ''} · Every mark comes from a fixed check. No AI judged anything.`}</p>
        </div>
      </header>
      <RunView run={run} assets={o.assets} />
    </main>,
  );
  const title = `${run.model.label}, ${when(run.startedAt)}`.replace(/[<&]/g, '');
  // Follows the light or dark setting of the reader.
  const theme = "document.documentElement.dataset.theme=matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'";
  return `<!doctype html>\n<html lang="en" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><script>${theme}</script><style>${o.css}</style></head><body>${body}</body></html>\n`;
}
