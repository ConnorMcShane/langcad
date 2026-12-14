import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import {
  PANEL_DEFAULT_WIDTH,
  PANEL_MAX_WIDTH,
  PANEL_MIN_WIDTH,
  clampPanelWidth,
  useWorkspace,
  workspaceStore,
  type PanelSide,
} from '../state/workspace-store';

const CSS_VAR: Record<PanelSide, string> = { left: '--left-col', right: '--right-col' };

/**
 * Drag handle between a panel and the viewport. During a drag it writes the grid
 * column directly on the workbench element, with no React render. The width is
 * committed to the store on release, which also persists it.
 */
export function ResizeHandle({ side, hidden }: { side: PanelSide; hidden: boolean }) {
  const drag = useRef<{ startX: number; startWidth: number; pending: number; workbench: HTMLElement } | null>(null);
  const width = useWorkspace((s) => (side === 'left' ? s.leftPanel.width : s.rightPanel.width));

  const widthFromStore = (): number => {
    const state = workspaceStore.getState();
    return side === 'left' ? state.leftPanel.width : state.rightPanel.width;
  };

  const applyWidth = (workbench: HTMLElement, width: number) => {
    workbench.style.setProperty(CSS_VAR[side], `${width}px`);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const workbench = e.currentTarget.parentElement;
    if (!workbench) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const startWidth = widthFromStore();
    drag.current = { startX: e.clientX, startWidth, pending: startWidth, workbench };
    e.currentTarget.classList.add('is-dragging');
    e.preventDefault();
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const delta = e.clientX - d.startX;
    const next = clampPanelWidth(side === 'left' ? d.startWidth + delta : d.startWidth - delta);
    d.pending = next;
    applyWidth(d.workbench, next);
  };

  const finish = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    e.currentTarget.classList.remove('is-dragging');
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    workspaceStore.getState().setPanelWidth(side, d.pending);
  };

  const nudge = (delta: number) => {
    workspaceStore.getState().setPanelWidth(side, widthFromStore() + delta);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 48 : 16;
    const outward = side === 'left' ? 1 : -1;
    if (e.key === 'ArrowLeft') nudge(-step * outward);
    else if (e.key === 'ArrowRight') nudge(step * outward);
    else if (e.key === 'Home') workspaceStore.getState().setPanelWidth(side, PANEL_MIN_WIDTH);
    else if (e.key === 'End') workspaceStore.getState().setPanelWidth(side, PANEL_MAX_WIDTH);
    else return;
    e.preventDefault();
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={side === 'left' ? 'Resize feature panel' : 'Resize assistant and properties panel'}
      aria-valuemin={PANEL_MIN_WIDTH}
      aria-valuemax={PANEL_MAX_WIDTH}
      aria-valuenow={width}
      tabIndex={hidden ? -1 : 0}
      hidden={hidden}
      title="Drag to resize. Double-click to reset."
      className={`resize-handle resize-${side}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
      onDoubleClick={() => workspaceStore.getState().setPanelWidth(side, PANEL_DEFAULT_WIDTH[side])}
      onKeyDown={onKeyDown}
    />
  );
}
