// The project name, its menu and the save status, at the top of the window. The name is edited in place. The menu is a
// desktop-style menu: Enter or ArrowDown opens it, the arrow keys move, Escape closes it and returns to the button.
// Export opens the Export dialog (STL or STEP of the built part).
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import { PROJECT_FILE_EXTENSION } from '@cad/config';
import { modelling } from '../../modelling/runtime';
import { projects } from '../runtime';
import { closeExport, exportStore, openExport } from '../../export/export-open';
import { ExportDialog } from '../../export/ui/ExportDialog';
import { useProjectState, pickProjectFile } from './use-project-state';
import { pickImportFile } from '../../import/import-state';
import './projects.css';

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const SAVE_KEYS = IS_MAC ? '⌘S' : 'Ctrl+S';
const OPEN_KEYS = IS_MAC ? '⌘O' : 'Ctrl+O';

interface MenuItem {
  readonly id: string;
  readonly label: string;
  readonly keys?: string;
  readonly disabled?: boolean;
  readonly title?: string;
  /** Starts a new group: a thin line is drawn above it. */
  readonly group?: boolean;
  readonly run: () => void;
}

/** The project name and status. Rendered inside the top bar. */
export function ProjectMenu() {
  const docName = useStore(modelling.store, (s) => s.document.name);
  const status = useProjectState((s) => s.status);
  const mode = useProjectState((s) => s.mode);
  const storageAvailable = useProjectState((s) => s.storageAvailable);
  const projectId = useProjectState((s) => s.projectId);
  const copyCount = useProjectState((s) => s.copies.length);
  const persistence = useProjectState((s) => s.persistence);

  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [focusIndex, setFocusIndex] = useState(-1);
  const exportOpen = useStore(exportStore, (s) => s.open);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const writer = mode === 'writer';
  // Grouped by what they are for: this project, its name and history, files in and out, and delete on its own.
  const items: MenuItem[] = [
    { id: 'new', label: 'New project', disabled: !storageAvailable, run: () => void projects.newProject() },
    { id: 'open', label: 'Open…', keys: OPEN_KEYS, disabled: !storageAvailable, run: () => projects.openDialog() },
    { id: 'save', label: 'Save', keys: SAVE_KEYS, disabled: !writer, title: writer ? undefined : 'This tab does not hold the project, so it cannot save it.', run: () => void projects.save() },
    { id: 'copy', label: 'Make a copy', disabled: !storageAvailable, run: () => void projects.makeCopy() },
    { id: 'rename', label: 'Rename', group: true, run: () => focusName() },
    { id: 'versions', label: 'Version history…', disabled: !storageAvailable, run: () => projects.openVersionHistory() },
    ...(copyCount > 0 ? [{ id: 'copies', label: `Unsaved copies (${copyCount})…`, run: () => projects.openRecovery() }] : []),
    { id: 'import-file', label: 'Import a file…', group: true, disabled: !writer, title: writer ? 'Import a STEP, STL or 3MF file into this part' : 'This tab does not hold the project, so it cannot import a file.', run: () => pickImportFile() },
    { id: 'export', label: 'Export…', title: 'Save the part as a file for printing or another CAD program', run: openExport },
    { id: 'import', label: 'Open project file…', group: true, disabled: !storageAvailable, run: () => pickProjectFile() },
    { id: 'download', label: 'Download project file', run: () => projects.downloadFile() },
    { id: 'delete', label: 'Delete project…', group: true, disabled: projectId === null, run: () => projectId && projects.askDelete(projectId) },
  ];
  const enabled = items.filter((i) => !i.disabled);

  function focusName(): void {
    setOpen(false);
    nameRef.current?.focus();
    nameRef.current?.select();
  }

  // Close on a click outside the menu.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  // Keyboard focus follows the highlighted item.
  useEffect(() => {
    if (!open || focusIndex < 0) return;
    const el = menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')[focusIndex];
    el?.focus();
  }, [open, focusIndex]);

  function closeMenu(returnFocus: boolean): void {
    setOpen(false);
    setFocusIndex(-1);
    if (returnFocus) buttonRef.current?.focus();
  }

  function openMenu(first: 'first' | 'none'): void {
    setOpen(true);
    setFocusIndex(first === 'first' ? 0 : -1);
  }

  function onButtonKey(e: KeyboardEvent<HTMLButtonElement>): void {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      openMenu('first');
    }
  }

  function onMenuKey(e: KeyboardEvent<HTMLDivElement>): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeMenu(true);
    } else if (e.key === 'Tab') {
      closeMenu(false);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setFocusIndex((i) => (i + 1) % enabled.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setFocusIndex((i) => (i <= 0 ? enabled.length - 1 : i - 1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setFocusIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setFocusIndex(enabled.length - 1);
    }
  }

  function choose(item: MenuItem): void {
    closeMenu(false);
    item.run();
  }

  function commitName(): void {
    if (draft === null) return;
    const value = draft;
    void projects.renameCurrent(value).then((result) => {
      setNameError(result.ok ? null : result.message);
      if (result.ok) setDraft(null);
    });
  }

  return (
    <div className="project-menu" ref={wrapRef}>
      <div className="project-name-row">
        <input
          ref={nameRef}
          className="project-name"
          aria-label="Project name"
          aria-invalid={nameError !== null}
          title={nameError ?? 'Click to rename'}
          data-testid="project-name"
          value={draft ?? docName}
          size={Math.max(8, Math.min(40, (draft ?? docName).length))}
          onFocus={() => setDraft((d) => d ?? docName)}
          onChange={(e) => {
            setDraft(e.target.value);
            setNameError(null);
          }}
          onBlur={() => {
            commitName();
            setDraft(null);
            setNameError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitName();
              nameRef.current?.blur();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              setDraft(null);
              setNameError(null);
              nameRef.current?.blur();
            }
          }}
        />
        <button
          ref={buttonRef}
          type="button"
          className="project-menu-button"
          aria-label="Project menu"
          aria-haspopup="menu"
          aria-expanded={open}
          data-testid="project-menu-button"
          title="Project menu"
          onClick={() => (open ? closeMenu(false) : openMenu('none'))}
          onKeyDown={onButtonKey}
        >
          <svg viewBox="0 0 10 6" width="10" height="6" aria-hidden="true">
            <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
        {open ? (
          <div ref={menuRef} className="project-menu-list" role="menu" aria-label="Project" data-testid="project-menu" onKeyDown={onMenuKey}>
            {items.map((item) =>
              item.disabled ? (
                <button key={item.id} type="button" role="menuitem" className={`menu-item ${item.group ? 'starts-group' : ''}`} disabled title={item.title} data-testid={`menu-${item.id}`}>
                  <span>{item.label}</span>
                  {item.keys ? <kbd>{item.keys}</kbd> : null}
                </button>
              ) : (
                <button key={item.id} type="button" role="menuitem" className={`menu-item ${item.group ? 'starts-group' : ''}`} title={item.title} data-testid={`menu-${item.id}`} onClick={() => choose(item)}>
                  <span>{item.label}</span>
                  {item.keys ? <kbd>{item.keys}</kbd> : null}
                </button>
              ),
            )}
            {persistence === 'denied' ? (
              <p className="menu-note" role="note">
                The browser may clear saved projects when it needs space. Download a project file to keep a copy.
              </p>
            ) : null}
            <p className="menu-note" role="note">
              Projects are kept on this computer.
            </p>
          </div>
        ) : null}
      </div>
      <span className={`save-status is-${status.kind}`} role="status" data-testid="save-status">
        {status.text}
      </span>
      {nameError ? <span className="name-error" role="alert">{nameError}</span> : null}
      {exportOpen ? (
        <ExportDialog
          onClose={() => {
            closeExport();
            buttonRef.current?.focus();
          }}
        />
      ) : null}
      <input
        type="file"
        hidden
        accept={`${PROJECT_FILE_EXTENSION},application/json`}
        data-testid="project-file-input"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          projects.importFile(await file.text()).catch(() => undefined);
        }}
      />
    </div>
  );
}
