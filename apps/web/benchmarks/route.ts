// Addresses inside the page, after the #. They can be bookmarked and shared.

import { useSyncExternalStore } from 'react';

export type Route =
  | { readonly page: 'board' }
  | { readonly page: 'runs' }
  | { readonly page: 'model'; readonly key: string }
  | { readonly page: 'run'; readonly id: string; readonly task?: string }
  | { readonly page: 'compare'; readonly before: string; readonly after: string };

export function parseRoute(hash: string): Route {
  const [page, a, b] = hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  if (page === 'runs') return { page };
  if (page === 'model' && a) return { page, key: a };
  if (page === 'run' && a) return { page, id: a, ...(b ? { task: b } : {}) };
  if (page === 'compare' && a && b) return { page, before: a, after: b };
  return { page: 'board' };
}

export const to = {
  board: '#/',
  runs: '#/runs',
  model: (key: string) => `#/model/${encodeURIComponent(key)}`,
  run: (id: string, task?: string) => `#/run/${encodeURIComponent(id)}${task ? `/${encodeURIComponent(task)}` : ''}`,
  compare: (before: string, after: string) => `#/compare/${encodeURIComponent(before)}/${encodeURIComponent(after)}`,
};

export function useHash(): string {
  return useSyncExternalStore(
    (notify) => {
      window.addEventListener('hashchange', notify);
      return () => window.removeEventListener('hashchange', notify);
    },
    () => window.location.hash,
  );
}
