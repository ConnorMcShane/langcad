import { PRODUCT_NAME } from '@cad/config';
import { appCommands } from '../commands/app-commands';
import { commandById } from '../commands/commands';
import { ProjectMenu } from '../projects/ui/ProjectMenu';
import { useWorkspace } from '../state/workspace-store';
import { useAssistant } from '../assistant/store';
import { sharingCompany } from '../assistant/store/selectors';
import { Icon } from '../ui/Icon';
import { ToolButton } from '../ui/ToolButton';
import { toggleToolSearch } from './tool-search/shortcut';
import { TOOL_SEARCH_BUTTON } from './tool-search/ToolSearch';
import { useState } from 'react';
import { IrPreview } from './IrPreview';

/** The product mark, the project name and menu with its save status, the privacy badge, theme and help. Undo and redo are on the command toolbar. */
export function TopBar() {
  const [irPreview, setIrPreview] = useState(false);
  const theme = useWorkspace((s) => s.theme);
  const toolSearchOpen = useWorkspace((s) => s.toolSearchOpen);
  const themeCommand = commandById(appCommands, 'appearance.theme');
  const helpCommand = commandById(appCommands, 'help.shortcuts');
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
        <ProjectMenu />
      </div>

      <div className="topbar-actions">
        <ToolButton label="Open isolated IR preview" onActivate={() => setIrPreview((open) => !open)} pressed={irPreview} testId="ir-preview-toggle">
          <span aria-hidden="true">IR</span>
        </ToolButton>
        <span className="status-chip" title={privacy} data-testid="privacy-badge">
          <span className="status-dot" aria-hidden="true" />
          Local workspace
        </span>
        <ToolButton
          label="Search tools"
          shortcut="Alt+C"
          onActivate={() => toggleToolSearch()}
          pressed={toolSearchOpen}
          tipSide="below-end"
          testId={TOOL_SEARCH_BUTTON}
        >
          <Icon name="search" />
        </ToolButton>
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
      <IrPreview open={irPreview} onClose={() => setIrPreview(false)} />
    </header>
  );
}
