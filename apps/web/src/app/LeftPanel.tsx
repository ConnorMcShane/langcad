import { appCommands } from '../commands/app-commands';
import { commandById } from '../commands/commands';
import { OriginTree } from '../features/origin/OriginTree';
import { PartControls } from '../features/part/PartControls';
import { RebuildStatus } from '../features/part/RebuildStatus';
import { FeatureDialog } from '../features/dialogs/FeatureDialog';
import { BodiesSection } from '../features/tree/BodiesSection';
import { FeatureTree } from '../features/tree/FeatureTree';
import { ParameterTable } from '../features/parameters/ParameterTable';
import { workspaceStore, useWorkspace, type OriginPlanesMode } from '../state/workspace-store';
import { Icon } from '../ui/Icon';
import { ToolButton } from '../ui/ToolButton';
import { PanelRail } from './PanelRail';

const ORIGIN_MODES: { value: OriginPlanesMode; label: string }[] = [
  { value: 'auto', label: 'Fade when solid' },
  { value: 'show', label: 'Always show' },
  { value: 'hide', label: 'Hide' },
];

export function LeftPanel() {
  const { width, collapsed } = useWorkspace((s) => s.leftPanel);
  const dialog = useWorkspace((s) => s.featureDialog);
  const originPlanes = useWorkspace((s) => s.originPlanes);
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
        <RebuildStatus />
        {dialog ? (
          <FeatureDialog />
        ) : (
          <>
            <PartControls />

            <div className="section-title origin-title">
              <span>Origin</span>
              <label className="origin-mode">
                <span className="sr-only">Origin planes</span>
                <select
                  value={originPlanes}
                  data-testid="origin-planes"
                  onChange={(e) => workspaceStore.getState().setOriginPlanes(e.target.value as OriginPlanesMode)}
                >
                  {ORIGIN_MODES.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <OriginTree />

            <BodiesSection />
            <FeatureTree />
            <ParameterTable />
          </>
        )}
      </div>
    </aside>
  );
}
