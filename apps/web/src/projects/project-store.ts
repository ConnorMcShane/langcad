// The store behind the project controller, and the check of a project text for keys that must not come in.

import type { ProjectState } from './project-types';

/**
 * The first key in a project file that must never be used: __proto__, constructor or prototype. Such a key could
 * change the objects the app builds from the file. Null when the text has none (or is not JSON, which the reader reports).
 */
export function unsafeKeyIn(text: string): string | null {
  let found: string | null = null;
  try {
    JSON.parse(text, (key, value: unknown) => {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        found = key;
        throw new Error('unsafe key');
      }
      return value;
    });
  } catch {
    // A text that is not JSON, or the reviver's stop: found says which key.
  }
  return found;
}

/** A small store with the same surface the UI reads: getState, setState and subscribe. */
export function createStoreFor(initial: ProjectState) {
  let state = initial;
  const listeners = new Set<(s: ProjectState, prev: ProjectState) => void>();
  return {
    getState: (): ProjectState => state,
    setState(partial: Partial<ProjectState>): void {
      const prev = state;
      const next = { ...state, ...partial };
      if (shallowEqual(prev, next)) return;
      state = next;
      for (const l of [...listeners]) l(next, prev);
    },
    subscribe(listener: (s: ProjectState, prev: ProjectState) => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function shallowEqual(a: ProjectState, b: ProjectState): boolean {
  const keys = Object.keys(a) as (keyof ProjectState)[];
  return keys.every((k) => Object.is(a[k], b[k]));
}

/** The store type the UI uses. */
export type ProjectStore = ReturnType<typeof createStoreFor>;
