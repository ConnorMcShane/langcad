import { useRef, type KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import { AssistantTab } from '../assistant/ui/AssistantWindow';
import { assistantWindowStore, openAssistantWindow } from '../assistant/ui/assistant-window';
import { PropertiesPanel } from '../features/properties/PropertiesPanel';
import { appCommands } from '../commands/app-commands';
import { commandById } from '../commands/commands';
import { useWorkspace, workspaceStore, type RightTab } from '../state/workspace-store';
import { Icon } from '../ui/Icon';
import { ToolButton } from '../ui/ToolButton';
import { PanelRail } from './PanelRail';

const TABS: { id: RightTab; label: string }[] = [
  { id: 'assistant', label: 'Assistant' },
  { id: 'properties', label: 'Properties' },
];

export function RightPanel() {
  const { width, collapsed, tab } = useWorkspace((s) => s.rightPanel);
  const tabRefs = useRef(new Map<RightTab, HTMLButtonElement>());
  const away = useStore(assistantWindowStore, (s) => s.win !== null);
  const toggle = commandById(appCommands, 'panel.right');

  if (collapsed) {
    return (
      <aside className="panel panel-right is-collapsed" aria-label="Assistant and properties (hidden)">
        <PanelRail side="right" label="Show assistant and properties" />
      </aside>
    );
  }

  const selectTab = (id: RightTab, focus: boolean) => {
    workspaceStore.getState().setRightTab(id);
    if (focus) tabRefs.current.get(id)?.focus();
  };

  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next = index;
    if (event.key === 'ArrowRight') next = (index + 1) % TABS.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + TABS.length) % TABS.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = TABS.length - 1;
    else return;
    event.preventDefault();
    const target = TABS[next];
    if (target) selectTab(target.id, true);
  };

  return (
    <aside className="panel panel-right" aria-label="Assistant and properties" style={{ width }}>
      <header className="panel-header panel-header-tabs">
        <div role="tablist" aria-label="Right panel mode" className="tabs">
          {TABS.map((t, index) => {
            const selected = tab === t.id;
            return (
              <button
                key={t.id}
                ref={(el) => {
                  if (el) tabRefs.current.set(t.id, el);
                  else tabRefs.current.delete(t.id);
                }}
                type="button"
                role="tab"
                id={`tab-${t.id}`}
                aria-selected={selected}
                aria-controls={`panel-${t.id}`}
                tabIndex={selected ? 0 : -1}
                className={`tab ${selected ? 'is-active' : ''}`}
                data-testid={`tab-${t.id}`}
                onClick={() => selectTab(t.id, false)}
                onKeyDown={(e) => onTabKey(e, index)}
              >
                {t.label}
              </button>
            );
          })}
        </div>
        <span className="panel-header-end">
          {tab === 'assistant' && !away ? (
            <ToolButton label="Open the assistant in its own window" onActivate={openAssistantWindow} tipSide="below" testId="assistant-window-open">
              <Icon name="own-window" />
            </ToolButton>
          ) : null}
          <ToolButton label="Hide assistant and properties" shortcut={toggle.shortcut} onActivate={() => toggle.run()} tipSide="below">
            <Icon name="panel-right" />
          </ToolButton>
        </span>
      </header>

      <div
        className="panel-body"
        role="tabpanel"
        id={`panel-${tab}`}
        aria-labelledby={`tab-${tab}`}
        tabIndex={0}
      >
        {tab === 'assistant' ? <AssistantTab /> : <PropertiesPanel />}
      </div>
    </aside>
  );
}
