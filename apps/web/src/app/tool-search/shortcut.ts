// Alt+C opens and closes tool search, as Onshape does. The key is matched by its physical position (KeyC), not by the
// character, because on a Mac Option+C types "ç" on the usual layout: the key event still reports KeyC. Only Alt is
// held: Ctrl, Cmd and Shift chords are left to the rest of the application.
import { workspaceStore } from '../../state/workspace-store';

export function isToolSearchKey(e: Pick<KeyboardEvent, 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>): boolean {
  return e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === 'KeyC';
}

/** Opens tool search, or closes it when it is open. */
export function toggleToolSearch(): void {
  const s = workspaceStore.getState();
  s.setToolSearchOpen(!s.toolSearchOpen);
}

/** Installs the Alt+C listener on the window, in the capture phase, so no tool takes the key first. Returns a disposer. */
export function installToolSearchShortcut(target: Window): () => void {
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.defaultPrevented || !isToolSearchKey(e)) return;
    e.preventDefault();
    e.stopPropagation();
    toggleToolSearch();
  };
  target.addEventListener('keydown', onKeyDown, true);
  return () => target.removeEventListener('keydown', onKeyDown, true);
}
