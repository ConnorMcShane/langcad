import { useEffect, type CSSProperties } from 'react';
import { installKeyboardShortcuts } from '../commands/keyboard';
import { installMeasureKeys, installMeasureWatch } from '../measure/measure-controller';
import { startFinishedSketches } from '../sketch-regions';
import { installUnloadGuard } from '../modelling/unload-guard';
import { projects } from '../projects/runtime';
import { installProjectShortcuts } from '../projects/shortcuts';
import { ProjectDialogs } from '../projects/ui/ProjectDialogs';
import { ImportDialogs } from '../import/ImportDialogs';
import { appCommands } from '../commands/app-commands';
import { installSketchShortcuts } from '../sketch-mode';
import { useWorkspace, type PanelLayout } from '../state/workspace-store';
import { ViewportPane } from '../viewport/ViewportPane';
import { CommandToolbar } from './CommandToolbar';
import { LeftPanel } from './LeftPanel';
import { installNarrowWindow } from './narrow-window';
import { ResizeHandle } from './ResizeHandle';
import { RightPanel } from './RightPanel';
import { GuideDialog } from '../guide/GuideDialog';
import { useGuide } from '../guide/guide-state';
import { ShortcutsDialog } from './ShortcutsDialog';
import { ToolSearch } from './tool-search/ToolSearch';
import { installToolSearchShortcut } from './tool-search/shortcut';
import { ProgramPane } from '../program/ProgramPane';
import { TopBar } from './TopBar';
import { AssistantWindow } from '../assistant/ui/AssistantWindow';
import { resumeConnector } from '../assistant/connector/connector-store';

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
  const programOpen = useWorkspace((s) => s.programOpen);
  const toolSearchOpen = useWorkspace((s) => s.toolSearchOpen);
  const guideOpen = useGuide((s) => s.open);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => installKeyboardShortcuts(window, appCommands), []);
  useEffect(() => installToolSearchShortcut(window), []);
  useEffect(() => installNarrowWindow(window), []);
  // Measure (P5-03): Escape leaves it, and a change to the part clears its picks.
  useEffect(() => {
    const dispose = [installMeasureKeys(window), installMeasureWatch()];
    return () => dispose.forEach((d) => d());
  }, []);
  useEffect(() => installProjectShortcuts(window, projects), []);
  useEffect(() => installSketchShortcuts(window), []);
  useEffect(() => {
    void projects.start();
  }, []);
  // Warns only when unsaved work would be lost. The project layer writes its journal first, so a kept copy does not warn.
  useEffect(() => installUnloadGuard(window, () => projects.leaveRisk()), []);
  useEffect(() => startFinishedSketches(), []);
  // Claude Code stays connected across a reload, when the user turned it on.
  useEffect(() => resumeConnector(), []);

  return (
    <div className="app">
      <TopBar />
      <CommandToolbar />
      <div className="workbench" style={columnVars(left, right)} data-left-collapsed={left.collapsed} data-right-collapsed={right.collapsed} data-program={programOpen}>
        <LeftPanel />
        <ResizeHandle side="left" hidden={left.collapsed} />
        <ViewportPane />
        {programOpen ? <ProgramPane /> : null}
        <ResizeHandle side="right" hidden={right.collapsed} />
        <RightPanel />
      </div>
      <AssistantWindow />
      <ProjectDialogs />
      <ImportDialogs />
      {shortcutsOpen ? <ShortcutsDialog /> : null}
      {guideOpen ? <GuideDialog /> : null}
      {toolSearchOpen ? <ToolSearch /> : null}
    </div>
  );
}
