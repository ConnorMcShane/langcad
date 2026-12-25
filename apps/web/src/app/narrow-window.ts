// In a narrow window there is room for one side panel beside the part. The other folds away, and comes back when there is room again.
import { workspaceStore, type PanelSide } from '../state/workspace-store';

export const NARROW = '(max-width: 699px)';

export function installNarrowWindow(win: Pick<Window, 'matchMedia'>): () => void {
  const query = win.matchMedia(NARROW);
  let folded: PanelSide | null = null;
  const fold = (side: PanelSide): void => {
    folded = side;
    workspaceStore.getState().setPanelCollapsed(side, true);
  };
  const bothOpen = (s = workspaceStore.getState()): boolean => !s.leftPanel.collapsed && !s.rightPanel.collapsed;
  const resized = (): void => {
    if (query.matches) {
      if (bothOpen()) fold('right');
    } else if (folded) {
      workspaceStore.getState().setPanelCollapsed(folded, false);
      folded = null;
    }
  };
  resized();
  query.addEventListener('change', resized);
  // Opening the one folds the other.
  const stop = workspaceStore.subscribe((s, before) => {
    if (query.matches && bothOpen(s) && !bothOpen(before)) fold(before.leftPanel.collapsed ? 'right' : 'left');
  });
  return () => {
    query.removeEventListener('change', resized);
    stop();
  };
}
