// The feature history of the left panel: every feature in order, with its status, and the rollback bar. Each row
// selects its feature (and so highlights its faces), edits, renames, suppresses or deletes it, and can be moved by
// dragging or with Alt+Up and Alt+Down. The rollback bar moves with the arrow keys when it has focus.
//
// The tree holds no CAD rules. It reads the modelling state and calls the controller; refusals come back as words.

import { Fragment, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import type { Feature, Id } from '@cad/document';
import { sketchMode } from '../../sketch-mode';
import { modelling } from '../../modelling/runtime';
import { bodyCatalog } from '../../viewport/body-catalog';
import { deleteWarning, dependencyNames, faceSelectionsOf, featureIcon, featureRows, owningFeature, type FeatureRow, type RowKind } from '../../modelling/feature-model';
import type { TopologyKeys } from '../../model/selection';
import { draftFromFeature } from '../../modelling/feature-forms';
import { useWorkspace, workspaceStore } from '../../state/workspace-store';
import { appCommands } from '../../commands/app-commands';
import { commandById } from '../../commands/commands';
import { Icon } from '../../ui/Icon';
import { ToolButton } from '../../ui/ToolButton';
import { ContextMenu, type ContextMenuItem } from '../../ui/ContextMenu';
import { regionsStore, workspaceHover } from '../../sketch-regions';
import { offerListPick, openFeatureDialog, openPlaneDialog, pickKindOf } from '../dialogs/dialog-session';
import { pickImportFile } from '../../import/import-state';
import { hiddenPlanes, planeVisibility } from '../../modelling/plane-visibility';
import type { DialogKind } from '../../modelling/feature-forms';
import type { OpResult } from '../../modelling/modelling-controller';

/** The dialog a feature kind opens, or null for kinds that have no dialog yet. */
function dialogKindOf(kind: RowKind): DialogKind | null {
  return kind === 'extrude' || kind === 'revolve' || kind === 'sweep' || kind === 'loft' || kind === 'helix' || kind === 'fillet' || kind === 'chamfer' || kind === 'shell' || kind === 'hole' || kind === 'pattern' || kind === 'mirror' || kind === 'boolean' || kind === 'split' || kind === 'thread' || kind === 'standardPart' || kind === 'place' || kind === 'cable' ? kind : null;
}

/**
 * The state a row shows as a chip. A built feature shows nothing: the state is still announced to screen readers.
 * A rebuild shows on the rows it has not finished yet. Failed, blocked, suppressed and other states always show.
 */
function chipOf(status: FeatureRow['status'], busy: boolean): string | null {
  if (status.tone === 'ok') return null;
  if (status.tone === 'pending') return busy ? 'Rebuilding' : status.label;
  return status.label;
}

const TONE_CLASS: Record<FeatureRow['status']['tone'], string> = {
  ok: 'is-ok',
  pending: 'is-muted',
  error: 'is-error',
  blocked: 'is-blocked',
  muted: 'is-muted',
  warn: 'is-warn',
};

export function FeatureTree({ filter = '' }: { filter?: string }) {
  const doc = useStore(modelling.store, (s) => s.document);
  const features = useStore(modelling.store, (s) => s.features);
  const busy = useStore(modelling.store, (s) => s.busy);
  const preview = useStore(modelling.store, (s) => s.preview);
  const dialog = useWorkspace((s) => s.featureDialog);
  const featureSelection = useWorkspace((s) => s.featureSelection);
  const rows = useMemo(() => featureRows(doc, features), [doc, features]);
  const query = filter.trim().toLowerCase();
  const shownRows = useMemo(
    () => (query === '' ? rows : rows.filter((r) => r.name.toLowerCase().includes(query) || r.kind.toLowerCase().includes(query))),
    [rows, query],
  );
  // A sketch that a feature uses is dimmed: it is part of that feature now.
  const usedSketches = useMemo(
    () => new Set(doc.features.filter((f) => f.kind === 'sketch' && dependencyNames(doc, f.id).dependents.length > 0).map((f) => f.id)),
    [doc],
  );
  // Sketches the user hid from the 3D view with their row's eye button.
  const hiddenSketches = useStore(regionsStore, (s) => s.hidden);
  const planesSaid = useStore(planeVisibility, (s) => s.said);
  const planesHidden = useMemo(() => hiddenPlanes(doc, planesSaid), [doc, planesSaid]);
  const [menu, setMenu] = useState<{ row: FeatureRow; x: number; y: number } | null>(null);
  const [barDragging, setBarDragging] = useState(false);
  const [confirm, setConfirm] = useState<Id | null>(null);
  const [renaming, setRenaming] = useState<Id | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dragId, setDragId] = useState<Id | null>(null);
  const [focusId, setFocusId] = useState<Id | null>(null);
  const buttonRefs = useRef(new Map<Id, HTMLButtonElement>());
  const barRef = useRef<HTMLLIElement | null>(null);
  // The bar is moved by the keyboard. Moving it remounts it in its new row, so focus is put back on it after the move.
  const barHadFocus = useRef(false);
  const locked = dialog !== null || preview !== null;

  // A face or edge picked in the viewport highlights the feature that made it in the tree.
  useEffect(
    () =>
      workspaceStore.subscribe((s, p) => {
        if (s.selection === p.selection) return;
        const owner = owningFeature(s.selection[s.selection.length - 1]);
        if (owner !== null && owner !== workspaceStore.getState().featureSelection) workspaceStore.getState().setFeatureSelection(owner);
      }),
    [],
  );

  const report = (result: OpResult) => setNotice(result.ok ? null : result.message);

  const select = (feature: Feature) => {
    // A sketch that is waiting for a plane takes an offset plane from its row.
    if (feature.kind === 'referencePlane' && sketchMode.offerReferencePlane(feature.id)) {
      setFocusId(feature.id);
      return;
    }
    // While a dialog is open, the row offers itself to the dialog. The dialog fills a field or says why not.
    if (offerListPick({ kind: feature.kind === 'sketch' ? 'sketch' : 'feature', id: feature.id, name: feature.name }) !== null) {
      setFocusId(feature.id);
      return;
    }
    const ws = workspaceStore.getState();
    ws.setFeatureSelection(feature.id);
    if (dialog === null) ws.selectItems(faceSelectionsOf(feature.id, bodyKeys()));
    setFocusId(feature.id);
  };

  /** Asks for a new plane for a sketch. The next origin plane or flat face picked becomes its plane (P3-07b). */
  const changePlane = (feature: Feature) => {
    if (feature.kind !== 'sketch') return;
    if (!sketchMode.choosePlaneFor(feature.id)) setNotice('Finish the open sketch first.');
  };

  const edit = (feature: Feature) => {
    if (feature.kind === 'sketch') {
      void sketchMode.editSketch(feature.id);
      return;
    }
    if (feature.kind === 'referencePlane') {
      openPlaneDialog({ mode: 'edit', featureId: feature.id });
      return;
    }
    if (!dialogKindOf(feature.kind)) return;
    const draft = draftFromFeature(feature);
    if (!draft) return;
    openFeatureDialog({ mode: 'edit', featureId: feature.id }, pickKindOf(feature.kind));
  };

  const toggleSuppressed = async (feature: Feature) => {
    setNotice(null);
    report(await modelling.setSuppressed(feature.id, !feature.suppressed));
  };

  const commitRename = async (feature: Feature, name: string) => {
    setRenaming(null);
    if (name.trim() === feature.name) return;
    report(await modelling.renameFeature(feature.id, name));
  };

  const remove = async (feature: Feature) => {
    setConfirm(null);
    const cascade = dependencyNames(doc, feature.id).dependents.length > 0;
    report(await modelling.deleteFeature(feature.id, cascade));
    if (workspaceStore.getState().featureSelection === feature.id) workspaceStore.getState().setFeatureSelection(null);
  };

  const move = async (feature: Feature, from: number, to: number) => {
    if (to < 0 || to >= doc.features.length || to === from) return;
    report(await modelling.moveFeature(feature.id, to));
    setFocusId(feature.id);
    requestAnimationFrame(() => buttonRefs.current.get(feature.id)?.focus());
  };

  const setRollbackTo = async (position: number) => {
    // position is how many features stay active: n means the end of the tree (no rollback).
    const n = doc.features.length;
    const clamped = Math.max(1, Math.min(n, position));
    const result = await modelling.setRollback(clamped === n ? null : doc.features[clamped - 1]!.id);
    // A refused move does not remount the bar, so it keeps its focus without a restore.
    if (!result.ok) barHadFocus.current = false;
    report(result);
  };

  const rollbackPosition = doc.rollbackFeatureId === null ? doc.features.length : doc.features.findIndex((f) => f.id === doc.rollbackFeatureId) + 1;

  const onRowKey = (event: KeyboardEvent<HTMLElement>, row: FeatureRow, feature: Feature) => {
    if (renaming === row.id) return;
    const i = row.index;
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      void move(feature, i, event.key === 'ArrowUp' ? i - 1 : i + 1);
      return;
    }
    let next: number | null = null;
    if (event.key === 'ArrowDown') next = i + 1;
    else if (event.key === 'ArrowUp') next = i - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = doc.features.length - 1;
    if (next !== null) {
      event.preventDefault();
      const target = doc.features[next];
      if (target) buttonRefs.current.get(target.id)?.focus();
      return;
    }
    if (event.key === 'F2') {
      event.preventDefault();
      setRenaming(row.id);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      setConfirm(row.id);
    } else if (event.key === ' ' && !event.shiftKey) {
      event.preventDefault();
      void toggleSuppressed(feature);
    }
  };

  // Focus goes back to the bar once it has been moved to its new row.
  useEffect(() => {
    if (!barHadFocus.current) return;
    barHadFocus.current = false;
    barRef.current?.focus();
  }, [rollbackPosition]);

  const onBarKey = (event: KeyboardEvent<HTMLLIElement>) => {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      barHadFocus.current = true;
      void setRollbackTo(rollbackPosition + (event.key === 'ArrowUp' ? -1 : 1));
    } else if (event.key === 'End' || event.key === 'Enter') {
      event.preventDefault();
      barHadFocus.current = true;
      void setRollbackTo(doc.features.length);
    }
  };

  /** The stable keys of every shown body's faces and edges, for picking a feature's own faces. */
  const bodyKeys = (): Record<string, TopologyKeys> => {
    const out: Record<string, TopologyKeys> = {};
    for (const [id, mesh] of Object.entries(bodyCatalog.getState().bodies)) {
      out[id] = { faces: mesh.faces.map((f) => f.key), edges: mesh.edges.map((e) => e.key), vertices: [] };
    }
    return out;
  };

  const onDrop = (event: DragEvent<HTMLElement>, target: FeatureRow) => {
    event.preventDefault();
    const from = dragId;
    setDragId(null);
    if (barDragging) {
      // Dropping the rollback line on a row rolls back everything after that row.
      setBarDragging(false);
      void setRollbackTo(target.index + 1);
      return;
    }
    if (!from || from === target.id) return;
    const feature = doc.features.find((f) => f.id === from);
    if (feature) void move(feature, doc.features.indexOf(feature), target.index);
  };

  const rollbackBar = (position: number) => (
    <li
      key="rollback-bar"
      ref={barRef}
      className="rollback-bar"
      role="separator"
      aria-label={`Rollback bar. Features after it are rolled back. Position ${position} of ${doc.features.length}.`}
      title={position === doc.features.length ? 'Roll back: drag to move the line. Features below it are rolled back.' : 'Rolled back below this line. Drag it down to roll forward.'}
      aria-valuemin={1}
      aria-valuemax={doc.features.length}
      aria-valuenow={position}
      tabIndex={0}
      draggable={!locked}
      data-testid="rollback-bar"
      onKeyDown={onBarKey}
      onDragStart={(e) => {
        setBarDragging(true);
        e.dataTransfer.setData('text/plain', 'rollback');
        e.dataTransfer.effectAllowed = 'move';
      }}
      onDragEnd={() => setBarDragging(false)}
    >
      <Icon name="rollback" size={12} />
      {/* The words are the tooltip and the accessible name, not a line of text under the bar. */}
      <span className="sr-only">{position === doc.features.length ? 'Roll back' : 'Rolled back below'}</span>
      {position !== doc.features.length ? (
        <button
          type="button"
          className="link-button"
          onClick={() => void setRollbackTo(doc.features.length)}
          data-testid="rollback-end"
        >
          Roll to end
        </button>
      ) : null}
    </li>
  );

  return (
    <div className="feature-tree-section">
      {notice ? (
        <p className="tree-notice" role="alert" data-testid="tree-notice">
          {notice}
        </p>
      ) : null}

      {rows.length === 0 ? (
        <div className="tree-empty-state" data-testid="feature-empty">
          <p className="muted">No features yet.</p>
          <button type="button" className="btn" data-testid="sample-part" disabled={busy} onClick={() => void modelling.loadSample().then((ok) => ok && commandById(appCommands, 'view.fit').run())}>
            Sample part
          </button>
        </div>
      ) : shownRows.length === 0 ? (
        <p className="tree-empty muted" data-testid="feature-no-match">
          Nothing matches “{filter.trim()}”.
        </p>
      ) : (
        <ul className="feature-list" aria-label="Features in order">
          {shownRows.map((row) => {
            const feature = doc.features[row.index]!;
            const selected = featureSelection === row.id;
            const isRenaming = renaming === row.id;
            const showBar = query === '' && rollbackPosition === row.index + 1 && rollbackPosition < doc.features.length;
            return (
              <Fragment key={row.id}>
                <li
                  className={`feature-row ${selected ? 'is-selected' : ''} ${row.rolledBack ? 'is-rolled-back' : ''} ${TONE_CLASS[row.status.tone]} ${dragId === row.id ? 'is-dragging' : ''} ${usedSketches.has(row.id) ? 'is-used' : ''}`}
                  onMouseEnter={row.kind === 'sketch' ? () => workspaceHover(row.id, null) : undefined}
                  onMouseLeave={row.kind === 'sketch' ? () => workspaceHover(null, null) : undefined}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setMenu({ row, x: e.clientX, y: e.clientY });
                  }}
                  data-testid={`feature-row-${row.id}`}
                  data-status={row.status.label}
                  title={row.status.tone === 'blocked' ? row.status.detail : undefined}
                  draggable={!locked && !isRenaming}
                  onDragStart={(e) => {
                    setDragId(row.id);
                    e.dataTransfer.setData('text/plain', row.id);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragOver={(e) => {
                    if (dragId || barDragging) e.preventDefault();
                  }}
                  onDrop={(e) => onDrop(e, row)}
                  onDragEnd={() => setDragId(null)}
                >
                  <div className="feature-row-main">
                    <Icon name={featureIcon(row.kind)} size={16} className="tree-icon" />
                    {isRenaming ? (
                      <input
                        className="rename-input"
                        aria-label={`Rename ${row.name}`}
                        defaultValue={row.name}
                        autoFocus
                        data-testid={`rename-${row.id}`}
                        onBlur={(e) => void commitRename(feature, e.currentTarget.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                          if (e.key === 'Escape') {
                            e.stopPropagation();
                            setRenaming(null);
                          }
                        }}
                      />
                    ) : (
                      <button
                        type="button"
                        ref={(el) => {
                          if (el) buttonRefs.current.set(row.id, el);
                          else buttonRefs.current.delete(row.id);
                        }}
                        className="feature-name"
                        aria-pressed={selected}
                        aria-describedby={`status-${row.id}`}
                        tabIndex={focusId === null ? (row.index === 0 ? 0 : -1) : focusId === row.id ? 0 : -1}
                        data-testid={`feature-select-${row.id}`}
                        onFocus={() => setFocusId(row.id)}
                        onClick={() => select(feature)}
                        onDoubleClick={() => edit(feature)}
                        onKeyDown={(e) => onRowKey(e, row, feature)}
                      >
                        <span className="feature-title">{row.name}</span>
                        <span className="feature-kind">{row.kind === 'unknown' ? 'Unsupported' : ''}</span>
                      </button>
                    )}
                    <span id={`status-${row.id}`} className="sr-only">
                      {row.status.label}
                    </span>
                    {chipOf(row.status, busy) ? (
                      <span className={`status-chip ${TONE_CLASS[row.status.tone]}`} aria-hidden="true">
                        {chipOf(row.status, busy)}
                      </span>
                    ) : null}
                    {row.kind === 'sketch' ? (
                      // Show and hide sits at the right end, as it does for parts. It stays in sight while the sketch is hidden.
                      <ToolButton
                        label={hiddenSketches.has(row.id) ? `Show ${row.name} in the view` : `Hide ${row.name} in the view`}
                        pressed={hiddenSketches.has(row.id)}
                        onActivate={() => regionsStore.getState().toggleHidden(row.id)}
                        className="row-eye"
                        testId={`sketch-visible-${row.id}`}
                      >
                        <Icon name={hiddenSketches.has(row.id) ? 'eye-off' : 'eye'} size={14} />
                      </ToolButton>
                    ) : row.kind === 'referencePlane' ? (
                      <ToolButton
                        label={planesHidden.has(row.id) ? `Show ${row.name} in the view` : `Hide ${row.name} in the view`}
                        pressed={planesHidden.has(row.id)}
                        onActivate={() => planeVisibility.getState().set(row.id, planesHidden.has(row.id) ? 'shown' : 'hidden')}
                        className="row-eye"
                        testId={`plane-visible-${row.id}`}
                      >
                        <Icon name={planesHidden.has(row.id) ? 'eye-off' : 'eye'} size={14} />
                      </ToolButton>
                    ) : null}
                  </div>
                  {isRenaming ? null : (
                    <div className="feature-row-actions">
                      {(dialogKindOf(row.kind) || row.kind === 'sketch' || row.kind === 'referencePlane') && !locked ? (
                        <ToolButton label={`Edit ${row.name}`} onActivate={() => edit(feature)} className="row-action" testId={`edit-${row.id}`}>
                          <Icon name="pencil" size={14} />
                        </ToolButton>
                      ) : null}
                      {feature.kind === 'import' && !locked ? (
                        <ToolButton label={`Replace the file of ${row.name}`} onActivate={() => pickImportFile({ kind: 'replace', featureId: feature.id })} className="row-action" testId={`replace-file-${row.id}`}>
                          <Icon name="body" size={13} />
                        </ToolButton>
                      ) : null}
                      <ToolButton
                        label={feature.suppressed ? `Unsuppress ${row.name}` : `Suppress ${row.name}`}
                        pressed={feature.suppressed}
                        onActivate={() => void toggleSuppressed(feature)}
                        disabled={locked}
                        className="row-action"
                        testId={`suppress-${row.id}`}
                      >
                        <Icon name="ban" size={14} />
                      </ToolButton>
                      <ToolButton label={`Rename ${row.name}`} onActivate={() => setRenaming(row.id)} disabled={locked} className="row-action" testId={`rename-button-${row.id}`}>
                        <Icon name="rename" size={14} />
                      </ToolButton>
                      <ToolButton label={`Delete ${row.name}`} onActivate={() => setConfirm(row.id)} disabled={locked} className="row-action" testId={`delete-${row.id}`}>
                        <Icon name="trash" size={14} />
                      </ToolButton>
                    </div>
                  )}
                  {row.status.detail && (row.status.tone !== 'ok' || row.kind === 'import') ? (
                    <p className="feature-detail" data-testid={`detail-${row.id}`}>
                      {row.status.detail}
                    </p>
                  ) : null}
                  {row.status.tone === 'blocked' && row.status.causes?.some((c) => c.featureId !== null) ? (
                    <div className="feature-detail-actions">
                      {row.status.causes.flatMap((c) => {
                        const cause = c.featureId === null ? undefined : doc.features.find((f) => f.id === c.featureId);
                        return cause ? (
                          <button key={c.node} type="button" className="btn" data-testid={`select-cause-${row.id}-${cause.id}`} onClick={() => select(cause)}>
                            Select {cause.name}
                          </button>
                        ) : [];
                      })}
                    </div>
                  ) : null}
                  {row.kind === 'sketch' && feature.kind === 'sketch' && feature.plane.kind === 'face' && (row.status.tone === 'error' || row.status.tone === 'blocked') && !locked ? (
                    <div className="feature-detail-actions">
                      <button type="button" className="btn" data-testid={`change-plane-${row.id}`} onClick={() => changePlane(feature)}>
                        Change plane
                      </button>
                    </div>
                  ) : null}
                  {confirm === row.id ? (
                    <div className="confirm-box" role="group" aria-label={`Delete ${row.name}`}>
                      <p>
                        {deleteWarning(doc, row.id) ?? `Delete ${row.name}?`}
                      </p>
                      <div className="confirm-actions">
                        <button type="button" className="btn btn-danger" data-testid={`confirm-delete-${row.id}`} onClick={() => void remove(feature)} autoFocus>
                          Delete
                        </button>
                        <button type="button" className="btn" onClick={() => setConfirm(null)}>
                          Keep it
                        </button>
                      </div>
                    </div>
                  ) : null}
                </li>
                {showBar ? rollbackBar(rollbackPosition) : null}
              </Fragment>
            );
          })}
          {query === '' && rollbackPosition === doc.features.length && doc.features.length > 0 ? rollbackBar(rollbackPosition) : null}
        </ul>
      )}
      {menu ? <RowMenu menu={menu} onClose={() => setMenu(null)} dialogKindOf={dialogKindOf} edit={edit} setRename={setRenaming} toggle={toggleSuppressed} rollTo={(pos) => void setRollbackTo(pos)} askDelete={setConfirm} changePlane={changePlane} locked={locked} /> : null}
    </div>
  );
}


/** The right-click menu of a feature row. Every item is an existing action of the row. */
function RowMenu({
  menu,
  onClose,
  dialogKindOf: kindOf,
  edit,
  setRename,
  toggle,
  rollTo,
  askDelete,
  changePlane,
  locked,
}: {
  menu: { row: FeatureRow; x: number; y: number };
  onClose: () => void;
  dialogKindOf: (kind: Feature['kind']) => DialogKind | null;
  edit: (feature: Feature) => void;
  setRename: (id: Id) => void;
  toggle: (feature: Feature) => Promise<void>;
  rollTo: (position: number) => void;
  askDelete: (id: Id) => void;
  changePlane: (feature: Feature) => void;
  locked: boolean;
}) {
  const { row } = menu;
  const feature = modelling.getState().document.features.find((f) => f.id === row.id);
  if (!feature) return null;
  const items: ContextMenuItem[] = [];
  if ((kindOf(feature.kind) || feature.kind === 'sketch') && !locked) items.push({ label: 'Edit', onSelect: () => edit(feature), testId: `menu-edit-${row.id}` });
  if (feature.kind === 'sketch' && !locked) items.push({ label: 'Change plane', onSelect: () => changePlane(feature), testId: `menu-change-plane-${row.id}` });
  items.push({ label: 'Rename', onSelect: () => setRename(row.id), disabled: locked, testId: `menu-rename-${row.id}` });
  items.push({
    label: feature.suppressed ? 'Unsuppress' : 'Suppress',
    onSelect: () => void toggle(feature),
    disabled: locked,
    testId: `menu-suppress-${row.id}`,
  });
  items.push({
    label: 'Roll back to here',
    onSelect: () => rollTo(row.index + 1),
    disabled: locked || row.index + 1 === modelling.getState().document.features.length,
    testId: `menu-rollback-${row.id}`,
  });
  items.push({ label: 'Delete', onSelect: () => askDelete(row.id), disabled: locked, testId: `menu-delete-${row.id}` });
  return <ContextMenu x={menu.x} y={menu.y} label={`${row.name} actions`} items={items} onClose={onClose} />;
}
