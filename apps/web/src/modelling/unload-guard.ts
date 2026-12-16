// Warns before the page is left while the part has work that would be lost. The caller decides what counts (the project
// layer's leaveRisk: unsaved work that no copy keeps). The browser shows its own confirmation; the text is not ours to set.

export interface UnloadEvent {
  returnValue?: unknown;
  preventDefault(): void;
}

export interface UnloadTarget {
  addEventListener(type: 'beforeunload', listener: (event: UnloadEvent) => void): void;
  removeEventListener(type: 'beforeunload', listener: (event: UnloadEvent) => void): void;
}

/** Installs the guard. Returns the function that removes it. */
export function installUnloadGuard(target: UnloadTarget, hasUnsavedWork: () => boolean): () => void {
  const onBeforeUnload = (event: UnloadEvent) => {
    if (!hasUnsavedWork()) return;
    event.preventDefault();
    event.returnValue = '';
  };
  target.addEventListener('beforeunload', onBeforeUnload);
  return () => target.removeEventListener('beforeunload', onBeforeUnload);
}
