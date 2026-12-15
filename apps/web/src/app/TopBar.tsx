import { PRODUCT_NAME } from '@cad/config';
import { appCommands } from '../commands/app-commands';
import { commandById } from '../commands/commands';
import { useWorkspace } from '../state/workspace-store';
import { Icon } from '../ui/Icon';
import { ToolButton } from '../ui/ToolButton';

export function TopBar() {
  const theme = useWorkspace((s) => s.theme);
  const themeCommand = commandById(appCommands, 'appearance.theme');
  const helpCommand = commandById(appCommands, 'help.shortcuts');
  const nextTheme = theme === 'dark' ? 'light' : 'dark';

  return (
    <header className="topbar">
      <div className="topbar-brand">
        <span className="brand-mark" aria-hidden="true">
          <Icon name="logo" size={18} />
        </span>
        <span className="brand-name">{PRODUCT_NAME}</span>
        <span className="topbar-sep" aria-hidden="true" />
        <span className="doc-name" title="No document is open. Save and load arrive with the document engine.">
          Untitled part studio
        </span>
      </div>

      <div className="topbar-actions">
        <span className="status-chip" title="Everything stays in this browser. Nothing is uploaded.">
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
