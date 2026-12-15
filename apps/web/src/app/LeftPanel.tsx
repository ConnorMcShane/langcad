import { useState } from 'react';
import { OriginTree } from '../features/origin/OriginTree';
import { PartStatus } from '../features/part/PartStatus';
import { RebuildStatus } from '../features/part/RebuildStatus';
import { BodiesSection } from '../features/tree/BodiesSection';
import { FeatureTree } from '../features/tree/FeatureTree';
import { ParameterTable } from '../features/parameters/ParameterTable';
import { modelling } from '../modelling/runtime';
import { useStore } from 'zustand';
import { workspaceStore, useWorkspace, type OriginPlanesMode } from '../state/workspace-store';
import { Icon } from '../ui/Icon';
import { ToolButton } from '../ui/ToolButton';
import { PanelRail } from './PanelRail';
import { commandById } from '../commands/commands';
import { appCommands } from '../commands/app-commands';

const ORIGIN_MODES: { value: OriginPlanesMode; label: string }[] = [
  { value: 'auto', label: 'Fade when solid' },
  { value: 'show', label: 'Always show' },
  { value: 'hide', label: 'Hide' },
];

/**
 * The model tree, top to bottom, as in the reference layout: Parameters, a filter, one Features list (the origin group,
 * then every sketch and feature in order, with the rollback line), then Parts. Dialogs open in the viewport, beside this
 * list, which stays usable while they are open.
 */
export function LeftPanel() {
  const { width, collapsed } = useWorkspace((s) => s.leftPanel);
  const originPlanes = useWorkspace((s) => s.originPlanes);
  const featureCount = useStore(modelling.store, (s) => s.document.features.length);
  const [filter, setFilter] = useState('');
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
        <span className="panel-title">Model</span>
        <ToolButton label="Hide feature panel" shortcut={toggle.shortcut} onActivate={() => toggle.run()} tipSide="below">
          <Icon name="panel-left" />
        </ToolButton>
      </header>

      <div className="panel-body">
        <RebuildStatus />
        <PartStatus />
        <ParameterTable />

        <label className="filter-field">
          <Icon name="filter" size={13} />
          <span className="sr-only">Filter by name or type</span>
          <input
            type="search"
            placeholder="Filter by name or type"
            value={filter}
            data-testid="filter-input"
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>

        <section className="features-section" aria-label="Features">
          <div className="section-title features-title">
            <span>Features ({featureCount})</span>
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
          <FeatureTree filter={filter} />
        </section>

        <BodiesSection filter={filter} />
      </div>
    </aside>
  );
}
