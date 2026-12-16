// Parts: the resulting solids, under the features, collapsible. Each row has a show and hide toggle. Hidden parts are not
// drawn and cannot be picked. Selecting a part's name selects the whole part in the viewport.

import { useStore } from 'zustand';
import { modelling } from '../../modelling/runtime';
import { partNameFor } from './part-name';
import { useWorkspace, workspaceStore } from '../../state/workspace-store';
import { Icon } from '../../ui/Icon';
import { ToolButton } from '../../ui/ToolButton';

export function BodiesSection({ filter = '' }: { filter?: string }) {
  const doc = useStore(modelling.store, (s) => s.document);
  const bodies = useStore(modelling.store, (s) => s.bodies);
  const hidden = useWorkspace((s) => s.hiddenBodies);
  const selection = useWorkspace((s) => s.selection);
  const open = useWorkspace((s) => s.treeExpanded.parts ?? true);
  const query = filter.trim().toLowerCase();
  const ids = Object.keys(bodies);
  const preview = useStore(modelling.store, (s) => s.preview);
  const nameOf = partNameFor(doc, preview?.document ?? null);
  const shown = query === '' ? ids : ids.filter((id) => nameOf(id).toLowerCase().includes(query) || 'part'.includes(query));

  return (
    <section className="bodies-section" aria-label="Parts">
      <div className="section-title section-toggle">
        <button
          type="button"
          className="section-toggle-button"
          aria-expanded={open}
          aria-controls="parts-body"
          onClick={() => workspaceStore.getState().setTreeExpanded('parts', !open)}
        >
          <Icon name={open ? 'chevron-down' : 'chevron-right'} size={12} />
          Parts ({ids.length})
        </button>
      </div>
      {open ? (
        <div id="parts-body">
          {ids.length === 0 ? (
            <p className="muted tree-empty" data-testid="bodies-empty">
              No parts yet.
            </p>
          ) : shown.length === 0 ? (
            <p className="muted tree-empty">Nothing matches “{filter.trim()}”.</p>
          ) : (
            <ul className="body-list" aria-label="Parts in the model">
              {shown.map((id) => {
                const visible = !hidden.includes(id);
                const selected = selection.some((s) => s.kind === 'body' && s.bodyId === id);
                return (
                  <li key={id} className={`body-row ${selected ? 'is-selected' : ''}`} data-testid={`body-row-${id}`}>
                    <ToolButton
                      label={visible ? `Hide ${nameOf(id)}` : `Show ${nameOf(id)}`}
                      pressed={!visible}
                      onActivate={() => workspaceStore.getState().setBodyVisible(id, !visible)}
                      className="row-action"
                      testId={`body-visible-${id}`}
                    >
                      <Icon name={visible ? 'eye' : 'eye-off'} size={13} />
                    </ToolButton>
                    <button
                      type="button"
                      className="body-name"
                      aria-pressed={selected}
                      data-testid={`body-select-${id}`}
                      onClick={() => workspaceStore.getState().selectItems([{ kind: 'body', bodyId: id }])}
                    >
                      <Icon name="body" size={14} className="tree-icon" />
                      <span className="tree-label">{nameOf(id)}</span>
                      {visible ? null : <span className="tag">Hidden</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}
