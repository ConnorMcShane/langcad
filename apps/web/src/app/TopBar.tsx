import { PRODUCT_NAME } from '@cad/config';
import { appCommands } from '../commands/app-commands';
import { commandById } from '../commands/commands';
import { showGuide } from '../guide/guide-state';
import { ProjectMenu } from '../projects/ui/ProjectMenu';
import { useWorkspace } from '../state/workspace-store';
import { useAssistant } from '../assistant/store';
import { sharingCompany } from '../assistant/store/selectors';
import { Icon } from '../ui/Icon';
import { Logo } from '../ui/Logo';
import { ToolButton } from '../ui/ToolButton';
import { toggleToolSearch } from './tool-search/shortcut';
import { TOOL_SEARCH_BUTTON } from './tool-search/ToolSearch';

/** The product mark, the project name and menu with its save status, the privacy badge, theme and help. Undo and redo are on the command toolbar. */
export function TopBar() {
  const programOpen = useWorkspace((s) => s.programOpen);
  const setProgramOpen = useWorkspace((s) => s.setProgramOpen);
  const theme = useWorkspace((s) => s.theme);
  const toolSearchOpen = useWorkspace((s) => s.toolSearchOpen);
  const themeCommand = commandById(appCommands, 'appearance.theme');
  const helpCommand = commandById(appCommands, 'help.shortcuts');
  const nextTheme = theme === 'dark' ? 'light' : 'dark';
  // Where assistant messages go depends on the selected model. The badge says so, and names the company when it is one.
  const company = useAssistant(sharingCompany);
  const privacy = company
    ? `Your projects are kept on this computer. When you use the assistant, your messages, your images, and the text and pictures of the open model go to ${company}.`
    : 'Your design stays on this computer.';

  return (
    <header className="topbar">
      <div className="topbar-brand">
        <span className="brand-mark" aria-hidden="true">
          <Logo size={22} />
        </span>
        <span className="brand-name">{PRODUCT_NAME}</span>
        <span className="topbar-sep" aria-hidden="true" />
        <ProjectMenu />
      </div>

      <div className="topbar-actions">
        <ToolButton label="Program: the model as text" onActivate={() => setProgramOpen(!programOpen)} pressed={programOpen} tipSide="below-end" testId="program-toggle">
          <Icon name="code" />
        </ToolButton>
        <ToolButton label="Benchmarks: how well AI models design parts" onActivate={() => window.open('/benchmarks/', '_blank')} tipSide="below-end" testId="benchmarks-link">
          <Icon name="chart" />
        </ToolButton>
        {/* A quiet padlock while everything stays here; it speaks up only when messages go to a company. */}
        <span className={`privacy-mark ${company ? 'is-shared' : ''}`} role="img" aria-label={privacy} title={privacy} data-testid="privacy-badge">
          <Icon name="lock" size={14} />
          {company ? <span aria-hidden="true">Shared with {company}</span> : null}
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
        <ToolButton label="User guide" onActivate={() => showGuide()} tipSide="below-end" testId="guide-button">
          <Icon name="book" />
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
