import { useStore } from 'zustand';
import { PRODUCT_NAME } from '@cad/config';
import { appCommands } from '../commands/app-commands';
import { commandById } from '../commands/commands';
import { modelling } from '../modelling/runtime';
import { useWorkspace } from '../state/workspace-store';
import { useAssistant } from '../assistant/store';
import { sharingCompany } from '../assistant/store/selectors';
import { Icon } from '../ui/Icon';
import { ToolButton } from '../ui/ToolButton';

/** The document's name, its undo and redo, and the privacy badge. Saving is not built yet, and the title says so. */
export function TopBar() {
  const theme = useWorkspace((s) => s.theme);
  const themeCommand = commandById(appCommands, 'appearance.theme');
  const helpCommand = commandById(appCommands, 'help.shortcuts');
  const undoCommand = commandById(appCommands, 'edit.undo');
  const redoCommand = commandById(appCommands, 'edit.redo');
  const docName = useStore(modelling.store, (s) => s.document.name);
  const canUndo = useStore(modelling.store, (s) => s.canUndo);
  const canRedo = useStore(modelling.store, (s) => s.canRedo);
  const nextTheme = theme === 'dark' ? 'light' : 'dark';
  // Where assistant messages go depends on the selected model. The badge says so, and names the company when it is one.
  // The design sentence stays true only while the assistant cannot see the design. Revisit it when it can (P6-02).
  const company = useAssistant(sharingCompany);
  const privacy = company
    ? `Your design stays on this computer. Messages and images you send in the assistant go to ${company}.`
    : 'Your design stays on this computer.';

  return (
    <header className="topbar">
      <div className="topbar-brand">
        <span className="brand-mark" aria-hidden="true">
          <Icon name="logo" size={18} />
        </span>
        <span className="brand-name">{PRODUCT_NAME}</span>
        <span className="topbar-sep" aria-hidden="true" />
        <span className="doc-name" title="This document is not saved yet. Reloading the page loses it.">
          {docName}
        </span>
      </div>

      <div className="topbar-actions">
        <ToolButton label={undoCommand.label} shortcut={undoCommand.shortcut} disabled={!canUndo} onActivate={() => undoCommand.run()} tipSide="below-end" testId="undo-button">
          <Icon name="undo" />
        </ToolButton>
        <ToolButton label={redoCommand.label} shortcut={redoCommand.shortcut} disabled={!canRedo} onActivate={() => redoCommand.run()} tipSide="below-end" testId="redo-button">
          <Icon name="redo" />
        </ToolButton>
        <span className="status-chip" title={privacy} data-testid="privacy-badge">
          <span className="status-dot" aria-hidden="true" />
          Local workspace
        </span>
        <ToolButton
          label={`Switch to ${nextTheme} theme`}
          shortcut={themeCommand.shortcut}
          onActivate={() => themeCommand.run()}
          tipSide="below-end"
          testId="theme-toggle"
        >
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
        </ToolButton>
        <ToolButton
          label={helpCommand.label}
          shortcut={helpCommand.shortcut}
          onActivate={() => helpCommand.run()}
          tipSide="below-end"
          testId="help-button"
        >
          <Icon name="help" />
        </ToolButton>
      </div>
    </header>
  );
}
