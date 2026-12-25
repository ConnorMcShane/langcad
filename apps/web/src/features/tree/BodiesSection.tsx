// Parts: the resulting solids, under the features, collapsible. Each row has a show and hide toggle. Hidden parts are not
// drawn and cannot be picked. Selecting a part's name selects the whole part in the viewport.

import { openSavePart } from '../../library/save-part';
import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { modelling } from '../../modelling/runtime';
import { isEditableTarget } from '../../commands/keyboard';
import { ContextMenu } from '../../ui/ContextMenu';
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
  // A right click on a part opens its menu: Delete part is the one item (P7-01).
  const looks = useStore(modelling.store, (s) => s.looks);
  const colorOf = (id: string) => {
    const color = looks.get(id)?.color;
    return color ? { color } : undefined;
  };
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);

  // The Delete key deletes the selected parts, when the selection is only parts and the key is not typed into a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' || isEditableTarget(e.target)) return;
      const bodyIds = selection.filter((s) => s.kind === 'body').map((s) => s.bodyId);
      if (bodyIds.length === 0 || bodyIds.length !== selection.length) return;
      e.preventDefault();
      void modelling.deletePart(bodyIds);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selection]);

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
                  <li
                    key={id}
                    className={`body-row ${selected ? 'is-selected' : ''}`}
                    data-testid={`body-row-${id}`}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setMenu({ id, x: e.clientX, y: e.clientY });
                    }}
                  >
                    <ToolButton
                      label={visible ? `Hide ${nameOf(id)}` : `Show ${nameOf(id)}`}
                      pressed={!visible}
                      onActivate={() => workspaceStore.getState().setBodyVisible(id, !visible)}
                      className={`row-eye ${visible ? '' : 'is-off'}`}
                      testId={`body-visible-${id}`}
                    >
                      <Icon name={visible ? 'eye' : 'eye-off'} size={14} />
                    </ToolButton>
                    <button
                      type="button"
                      className="body-name"
                      aria-pressed={selected}
                      data-testid={`body-select-${id}`}
                      onClick={() => workspaceStore.getState().selectItems([{ kind: 'body', bodyId: id }])}
                    >
                      <Icon name="body" size={16} className="tree-icon" style={colorOf(id)} />
                      <span className="tree-label">{nameOf(id)}</span>
                      {visible ? null : <span className="sr-only">Hidden</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
      {menu ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label={`${nameOf(menu.id)} actions`}
          items={[{ label: 'Colour and material', testId: 'part-menu-look', onSelect: () => { const ws = workspaceStore.getState(); ws.selectItems([{ kind: 'body', bodyId: menu.id }]); ws.setRightTab('properties'); ws.setPanelCollapsed('right', false); } }, { label: 'Save to library', testId: 'part-menu-save', onSelect: () => { workspaceStore.getState().selectItems([{ kind: 'body', bodyId: menu.id }]); void openSavePart(); } }, { label: 'Delete part', testId: 'part-menu-delete', onSelect: () => void modelling.deletePart([menu.id]) }]}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </section>
  );
}
