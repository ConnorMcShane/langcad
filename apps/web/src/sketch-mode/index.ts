// The app's sketch mode: one manager over the workspace store and the modelling controller (P3-02).
import { workspaceStore } from '../state/workspace-store';
import { modelling } from '../modelling/runtime';
import { SketchModeManager } from './sketch-mode';

export const sketchMode = new SketchModeManager({ workspace: workspaceStore, modelling });

/** Shift+S starts a sketch. Escape cancels a pending plane pick. Other keys belong to the sketch or the app. */
export function installSketchShortcuts(target: Window): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (e.key === 'S' && e.shiftKey) {
      if (sketchMode.active) return;
      e.preventDefault();
      sketchMode.startSketch();
      return;
    }
    if (e.key === 'Escape' && sketchMode.getState().phase === 'picking') {
      sketchMode.cancelPick();
    }
  };
  // Capture phase: Shift+S starts a sketch before the application's section command (key S) can claim it.
  target.addEventListener('keydown', onKey, true);
  return () => target.removeEventListener('keydown', onKey, true);
}
