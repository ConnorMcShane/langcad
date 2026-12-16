import { useEffect, type CSSProperties } from 'react';
import { installKeyboardShortcuts } from '../commands/keyboard';
import { startFinishedSketches } from '../sketch-regions';
import { modelling } from '../modelling/runtime';
import { installUnloadGuard } from '../modelling/unload-guard';
import { appCommands } from '../commands/app-commands';
import { installSketchShortcuts } from '../sketch-mode';
import { SketchToolbarRow } from '../sketch-mode/SketchToolbarRow';
import { useWorkspace, type PanelLayout } from '../state/workspace-store';
import { ViewportPane } from '../viewport/ViewportPane';
import { LeftPanel } from './LeftPanel';
import { ResizeHandle } from './ResizeHandle';
import { RightPanel } from './RightPanel';
import { ShortcutsDialog } from './ShortcutsDialog';
import { TopBar } from './TopBar';

const RAIL_WIDTH = 28;
const HANDLE_WIDTH = 6;

function columnVars(left: PanelLayout, right: PanelLayout): CSSProperties {
  return {
    '--left-col': `${left.collapsed ? RAIL_WIDTH : left.width}px`,
    '--right-col': `${right.collapsed ? RAIL_WIDTH : right.width}px`,
    '--left-handle': `${left.collapsed ? 0 : HANDLE_WIDTH}px`,
    '--right-handle': `${right.collapsed ? 0 : HANDLE_WIDTH}px`,
  } as CSSProperties;
}

export function App() {
  const theme = useWorkspace((s) => s.theme);
  const left = useWorkspace((s) => s.leftPanel);
  const right = useWorkspace((s) => s.rightPanel);
  const shortcutsOpen = useWorkspace((s) => s.shortcutsOpen);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => installKeyboardShortcuts(window, appCommands), []);
  useEffect(() => installSketchShortcuts(window), []);
  useEffect(() => startFinishedSketches(), []);
  useEffect(() => installUnloadGuard(window, () => modelling.getState().document.features.length > 0), []);

  return (
    <div className="app">
      <TopBar />
      <SketchToolbarRow />
      <div className="workbench" style={columnVars(left, right)} data-left-collapsed={left.collapsed} data-right-collapsed={right.collapsed}>
        <LeftPanel />
        <ResizeHandle side="left" hidden={left.collapsed} />
        <ViewportPane />
        <ResizeHandle side="right" hidden={right.collapsed} />
        <RightPanel />
      </div>
      {shortcutsOpen ? <ShortcutsDialog /> : null}
    </div>
  );
}
