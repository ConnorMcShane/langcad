// Reads the project store from React. Selectors return the same value until the store changes it, so a component
// re-renders only when the part of the state it reads changes.
import { useSyncExternalStore } from 'react';
import { projects } from '../runtime';
import type { ProjectState } from '../project-controller';

export function useProjectState<T>(select: (s: ProjectState) => T): T {
  return useSyncExternalStore(
    (listener) => projects.store.subscribe(() => listener()),
    () => select(projects.store.getState()),
  );
}

/** Opens the browser's file picker of the project menu's hidden input. */
export function pickProjectFile(): void {
  document.querySelector<HTMLInputElement>('[data-testid="project-file-input"]')?.click();
}
