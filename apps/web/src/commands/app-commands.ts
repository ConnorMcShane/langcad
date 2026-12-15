import { workspaceStore } from '../state/workspace-store';
import { modelling } from '../modelling/runtime';
import { runViewportCommand } from '../viewport/viewport-registry';
import { createCommands, type CommandDef } from './commands';

/** The application's command list, bound to the live store and viewport. */
export const appCommands: readonly CommandDef[] = createCommands({
  store: workspaceStore,
  runViewport: runViewportCommand,
  undo: () => void modelling.undo(),
  redo: () => void modelling.redo(),
});
