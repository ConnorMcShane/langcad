import { appCommands } from '../commands/app-commands';
import { commandById } from '../commands/commands';
import { OriginTree } from '../features/origin/OriginTree';
import { PartControls } from '../features/part/PartControls';
import { useWorkspace } from '../state/workspace-store';
import { Icon, type IconName } from '../ui/Icon';
import { ToolButton } from '../ui/ToolButton';
import { PanelRail } from './PanelRail';

interface PlannedItem {
  label: string;
  icon: IconName;
  phase: string;
}

/** Feature families from spec section 8.1 that are not built yet. Shown plainly, with no controls. */
const PLANNED: PlannedItem[] = [
  { label: 'Feature history', icon: 'history', phase: 'Phase 2' },
  { label: 'Sketches', icon: 'sketch', phase: 'Phase 3' },
  { label: 'Bodies', icon: 'body', phase: 'Phase 4' },
  { label: 'Components', icon: 'component', phase: 'Later' },
];

export function LeftPanel() {
  const { width, collapsed } = useWorkspace((s) => s.leftPanel);
  const toggle = commandById(appCommands, 'panel.left');

  if (collapsed) {
    return (
      <aside className="panel panel-left is-collapsed" aria-label="Feature panel (hidden)">
        <PanelRail side="left" label="Show feature panel" />
      </aside>
    );
  }

  return (
    <aside className="panel panel-left" aria-label="Feature panel" style={{ width }}>
      <header className="panel-header">
        <span className="panel-title">Features</span>
        <ToolButton label="Hide feature panel" shortcut={toggle.shortcut} onActivate={() => toggle.run()} tipSide="below">
          <Icon name="panel-left" />
        </ToolButton>
      </header>

      <div className="panel-body">
        <div className="section-title">Origin</div>
        <OriginTree />

        <PartControls />

        <div className="section-title section-title-muted">Not built yet</div>
        <ul className="planned-list" aria-label="Feature families not built yet">
          {PLANNED.map((item) => (
            <li key={item.label} className="planned-row">
              <Icon name={item.icon} size={14} className="tree-icon" />
              <span className="tree-label">{item.label}</span>
              <span className="tag">{item.phase}</span>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}
