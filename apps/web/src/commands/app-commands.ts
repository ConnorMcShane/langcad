import { workspaceStore } from '../state/workspace-store';
import { closeFeatureDialog, closeJointDialog, closePlaneDialog } from '../features/dialogs/dialog-session';
import { modelling } from '../modelling/runtime';
import { sketchMode } from '../sketch-mode';
import { runViewportCommand } from '../viewport/viewport-registry';
import { createCommands, type CommandDef } from './commands';

/** The application's command list, bound to the live store and viewport. */
export const appCommands: readonly CommandDef[] = createCommands({
  store: workspaceStore,
  runViewport: runViewportCommand,
  // Undo and redo say why they did nothing: a dialog is open, or there is nothing to step back to.
  undo: () => {
    if (sketchMode.active) {
      void sketchMode.undo();
      return;
    }
    if (workspaceStore.getState().featureDialog ?? workspaceStore.getState().jointDialog) return workspaceStore.getState().showNotice('Undo is not available while a feature dialog is open. Press OK or Cancel first.');
    void modelling.undo().then((ok) => {
      if (!ok) workspaceStore.getState().showNotice('Nothing to undo.');
    });
  },
  redo: () => {
    if (sketchMode.active) {
      void sketchMode.redo();
      return;
    }
    if (workspaceStore.getState().featureDialog ?? workspaceStore.getState().jointDialog) return workspaceStore.getState().showNotice('Redo is not available while a feature dialog is open. Press OK or Cancel first.');
    void modelling.redo().then((ok) => {
      if (!ok) workspaceStore.getState().showNotice('Nothing to redo.');
    });
  },
  cancelDialog: () => {
    // Escape cancels whichever dialog is open, wherever the focus is (the plane dialog is closed here, not only from its form).
    if (workspaceStore.getState().planeDialog !== null) {
      closePlaneDialog();
      return true;
    }
    if (workspaceStore.getState().jointDialog !== null) {
      closeJointDialog();
      return true;
    }
    if (workspaceStore.getState().featureDialog === null) return false;
    closeFeatureDialog();
    return true;
  },
});
