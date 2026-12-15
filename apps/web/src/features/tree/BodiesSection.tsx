// Bodies in the tree: one row per shown body, with a visibility toggle. Hidden bodies are not drawn and cannot be picked.
// Selecting a body's name selects the whole body in the viewport.

import { useStore } from 'zustand';
import { modelling } from '../../modelling/runtime';
import { useWorkspace, workspaceStore } from '../../state/workspace-store';
import { Icon } from '../../ui/Icon';
import { ToolButton } from '../../ui/ToolButton';

export function BodiesSection() {
  const doc = useStore(modelling.store, (s) => s.document);
  const bodies = useStore(modelling.store, (s) => s.bodies);
  const hidden = useWorkspace((s) => s.hiddenBodies);
  const selection = useWorkspace((s) => s.selection);
  const ids = Object.keys(bodies);
  const nameOf = (id: string) => doc.features.find((f) => f.id === id)?.name ?? id;

  return (
    <section className="bodies-section" aria-label="Bodies">
      <div className="section-title">
        <span>Bodies</span>
        <span className="section-count">{ids.length}</span>
      </div>
      {ids.length === 0 ? (
        <p className="muted tree-empty" data-testid="bodies-empty">
          No bodies yet. A new body comes from an extrude or a revolve.
        </p>
      ) : (
        <ul className="body-list" aria-label="Bodies in the model">
          {ids.map((id) => {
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
    </section>
  );
}
