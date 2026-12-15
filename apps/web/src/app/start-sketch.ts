// The one entry point for starting a sketch. The Sketch button calls it. Sketch mode is not connected yet, so the
// button is hidden (SKETCH_TOOL_AVAILABLE in part-tools.ts is false) and this function is not reachable from the UI.
import { workspaceStore } from '../state/workspace-store';

export function startSketch(): void {
  workspaceStore.getState().showNotice('Sketch mode is not connected yet.');
}
