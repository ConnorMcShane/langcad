// Dialogs and notices of the project layer: the Open list, the unsaved copies (recovery), the questions (unsaved work,
// HISTORY_UNAVAILABLE, delete) and the notice strip. Every dialog closes with Escape, and keeps the focus inside.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { useStore } from 'zustand';
import { PRODUCT_NAME } from '@cad/config';
import { modelling } from '../../modelling/runtime';
import { projects } from '../runtime';
import { countWords, formatWhen, validName } from '../format';
import type { Notice, NoticeAction, ProjectRow } from '../project-controller';
import { autoDismissMs } from '../notice-timing';
import type { RecoveryCandidate } from '@cad/persistence';
import { pickProjectFile, useProjectState } from './use-project-state';
import './projects.css';

/** Keeps Tab and Shift+Tab inside the element, and moves the focus into it when it opens. */
function useFocusWithin(ref: RefObject<HTMLElement | null>, initial?: string): (e: KeyboardEvent<HTMLElement>) => void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const target = (initial ? el.querySelector<HTMLElement>(initial) : null) ?? firstFocusable(el);
    target?.focus();
    // Returns the focus to what had it when the dialog opened, as a desktop dialog does.
    const previous = document.activeElement as HTMLElement | null;
    return () => previous?.focus?.();
    // The dialog's focus is set once, when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (e) => {
    if (e.key !== 'Tab' || !ref.current) return;
    const items = focusables(ref.current);
    if (items.length === 0) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };
}

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), [tabindex="0"]')).filter((el) => el.offsetParent !== null || el === document.activeElement);
}

function firstFocusable(root: HTMLElement): HTMLElement | undefined {
  return focusables(root)[0];
}

/** A dialog box. `modal` puts a scrim behind it; without it, the rest of the window stays usable. */
function Frame(props: {
  title: string;
  titleId: string;
  modal: boolean;
  testId: string;
  initialFocus?: string;
  onEscape: () => void;
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const trap = useFocusWithin(ref, props.initialFocus);
  const box = (
    <div
      ref={ref}
      role="dialog"
      aria-modal={props.modal}
      aria-labelledby={props.titleId}
      className={`dialog project-dialog ${props.className ?? ''}`.trim()}
      data-testid={props.testId}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          props.onEscape();
          return;
        }
        trap(e);
      }}
    >
      <header className="dialog-header">
        <h2 id={props.titleId}>{props.title}</h2>
        <button type="button" className="icon-only" aria-label={`Close ${props.title.toLowerCase()}`} onClick={props.onEscape}>
          ×
        </button>
      </header>
      {props.children}
    </div>
  );
  if (!props.modal) return <div className="project-floating">{box}</div>;
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && props.onEscape()}>
      {box}
    </div>
  );
}

/** Routes the open dialog to its box. */
export function ProjectDialogs() {
  const dialog = useProjectState((s) => s.dialog);
  if (!dialog) return null;
  if (dialog.kind === 'open') return <OpenDialog />;
  if (dialog.kind === 'recovery') return <RecoveryDialog />;
  if (dialog.kind === 'versions') return <VersionsDialog />;
  return <QuestionDialog />;
}

// ---------- Open ----------

const SEARCH_THRESHOLD = 8;

function OpenDialog() {
  const list = useProjectState((s) => s.list);
  const projectId = useProjectState((s) => s.projectId);
  const storageAvailable = useProjectState((s) => s.storageAvailable);
  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; text: string; error: string | null } | null>(null);
  const q = query.trim().toLowerCase();
  const rows = q ? list.rows.filter((r) => r.name.toLowerCase().includes(q)) : list.rows;

  // The list loads after the dialog opens, so the focus moves to the first project once it is there.
  useEffect(() => {
    if (list.loading || list.rows.length === 0) return;
    const active = document.activeElement as HTMLElement | null;
    const onClose = !active || active === document.body || (active.getAttribute('aria-label') ?? '').startsWith('Close ');
    if (onClose) document.querySelector<HTMLElement>('[data-testid="open-dialog"] .project-row-open')?.focus();
  }, [list.loading, list.rows.length]);

  return (
    <Frame title="Open project" titleId="open-project-title" modal testId="open-dialog" initialFocus="input[type='search'], .project-row-open" onEscape={() => projects.closeDialog()}>
      <div className="dialog-body project-list-body">
        {list.rows.length >= SEARCH_THRESHOLD ? (
          <input type="search" className="project-search" aria-label="Search projects" placeholder="Search projects" value={query} data-testid="project-search" onChange={(e) => setQuery(e.target.value)} />
        ) : null}
        {list.error ? (
          <p className="project-empty is-error" role="alert">
            {list.error}
          </p>
        ) : null}
        {list.loading && list.rows.length === 0 ? <p className="project-empty">Loading projects…</p> : null}
        {!list.loading && !list.error && list.rows.length === 0 ? <p className="project-empty">No projects yet. Make a new project to start.</p> : null}
        {!list.error && list.rows.length > 0 && rows.length === 0 ? <p className="project-empty">No project matches “{query.trim()}”.</p> : null}
        {rows.length > 0 ? (
          <ul className="project-list" role="list" data-testid="project-list">
            {rows.map((row, i) => (
              <ProjectListRow
                key={row.id}
                row={row}
                isOpen={row.id === projectId}
                autoFocus={i === 0}
                storageAvailable={storageAvailable}
                renaming={renaming?.id === row.id ? renaming : null}
                onRename={(text) => setRenaming({ id: row.id, text, error: null })}
                onRenameChange={(text) => setRenaming((r) => (r ? { ...r, text, error: null } : r))}
                onRenameDone={async (save) => {
                  if (!renaming) return;
                  if (!save) return setRenaming(null);
                  const checked = validName(renaming.text);
                  if (!checked.ok) return setRenaming({ ...renaming, error: checked.error.message });
                  const result = await projects.renameProject(row.id, renaming.text);
                  if (result.ok) setRenaming(null);
                  else setRenaming({ ...renaming, error: result.message });
                }}
              />
            ))}
          </ul>
        ) : null}
      </div>
      <footer className="dialog-footer">
        <button type="button" className="btn" data-testid="open-new" disabled={!storageAvailable} onClick={() => void projects.newProject()}>
          New project
        </button>
        <button type="button" className="btn" data-testid="open-file" disabled={!storageAvailable} onClick={() => pickProjectFile()}>
          Open project file…
        </button>
      </footer>
    </Frame>
  );
}

function ProjectListRow(props: {
  row: ProjectRow;
  isOpen: boolean;
  autoFocus: boolean;
  storageAvailable: boolean;
  renaming: { text: string; error: string | null } | null;
  onRename: (text: string) => void;
  onRenameChange: (text: string) => void;
  onRenameDone: (save: boolean) => void;
}) {
  const { row, renaming } = props;
  const copies = row.unsavedCopies;
  if (renaming) {
    return (
      <li className="project-row is-renaming">
        <input
          className="project-rename"
          aria-label={`New name for ${row.name}`}
          aria-invalid={renaming.error !== null}
          autoFocus
          value={renaming.text}
          onChange={(e) => props.onRenameChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') props.onRenameDone(true);
            if (e.key === 'Escape') {
              e.stopPropagation();
              props.onRenameDone(false);
            }
          }}
        />
        <button type="button" className="btn" onClick={() => props.onRenameDone(true)}>
          Rename
        </button>
        {renaming.error ? (
          <span className="name-error" role="alert">
            {renaming.error}
          </span>
        ) : null}
      </li>
    );
  }
  return (
    <li className="project-row" data-testid="project-row">
      <button
        type="button"
        className={`project-row-open${props.autoFocus ? ' is-first' : ''}`}
        disabled={!props.storageAvailable}
        onClick={() => void projects.openProject(row.id)}
        aria-label={`Open ${row.name}`}
      >
        <span className="project-row-name">{row.name}</span>
        <span className="project-row-meta">Last changed {formatWhen(row.modifiedAt)}</span>
      </button>
      <span className="project-row-marks">
        {props.isOpen ? <span className="tag">Open</span> : null}
        {copies !== null && copies > 0 ? (
          <span className="tag is-recovery" data-testid="recovery-mark" title="Unsaved copies are kept for this project. Open it to review them.">
            {countWords(copies, 'unsaved copy', 'unsaved copies')}
          </span>
        ) : null}
      </span>
      <button type="button" className="icon-only" aria-label={`Rename ${row.name}`} onClick={() => props.onRename(row.name)}>
        ✎
      </button>
      <button
        type="button"
        className="icon-only"
        aria-label={`Delete ${row.name}`}
        onClick={() => projects.askDelete(row.id, 'open')}
      >
        ⌫
      </button>
    </li>
  );
}

// ---------- Recovery (unsaved copies) ----------

/** One row of the recovery list: the saved file, or an unsaved copy. Times only order what is shown. */
type RecoveryEntry = { readonly kind: 'saved'; readonly key: string; readonly time: string } | { readonly kind: 'copy'; readonly key: string; readonly copy: RecoveryCandidate; readonly time: string };

function RecoveryDialog() {
  const copies = useProjectState((s) => s.copies);
  const savedAt = useProjectState((s) => s.savedAt);
  const projectName = useStore(modelling.store, (s) => s.document.name);
  const mode = useProjectState((s) => s.mode);
  const previewCopyId = useProjectState((s) => s.previewCopyId);
  const blocked = mode === 'blocked';
  const [selected, setSelected] = useState<string | null>(null);

  // The saved file and every copy, newest first. The newest is marked in words, so the order does not depend on colour.
  const entries: RecoveryEntry[] = [
    ...(savedAt !== null && !blocked ? [{ kind: 'saved' as const, key: 'saved', time: savedAt }] : []),
    ...copies.map((copy) => ({ kind: 'copy' as const, key: copy.id, copy, time: copy.savedAt })),
  ].sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0));
  const newestKey = entries[0]?.key;
  const chosen = entries.find((e) => e.key === (selected ?? newestKey)) ?? entries[0];
  if (!chosen) return null;
  const chosenCopy = chosen.kind === 'copy' ? chosen.copy : null;

  return (
    <Frame
      title="Unsaved copies"
      titleId="recovery-title"
      modal={false}
      testId="recovery-dialog"
      className="is-recovery"
      initialFocus=".recovery-restore, [data-testid='copy-keep-saved']"
      onEscape={() => projects.closeDialog()}
    >
      <div className="dialog-body">
        <p className="dialog-lead">
          {blocked
            ? 'This project’s saved file cannot be read. These copies of the work are kept. Restore one to continue. Saving then replaces the damaged file, and the damaged file is kept as a copy.'
            : `${PRODUCT_NAME} kept these versions of the work. Restore one to continue from it. Choosing a version removes nothing: delete a copy only with its own button.`}
        </p>
        <ul className="copy-list" role="radiogroup" aria-label="Versions, newest first">
          {entries.map((entry) => (
            <RecoveryRow
              key={entry.key}
              entry={entry}
              name={entry.kind === 'saved' ? projectName : entry.copy.project.document.name}
              newest={entry.key === newestKey}
              checked={entry.key === chosen.key}
              onPick={() => setSelected(entry.key)}
            />
          ))}
        </ul>
        <p className="copy-detail" data-testid="copy-detail">
          {chosenCopy ? describeCopy(chosenCopy) : `The saved file: ${projectName}. This is the version in the project file.`}
        </p>
      </div>
      <footer className="dialog-footer">
        <button
          type="button"
          className="btn"
          data-testid="copy-look"
          disabled={!chosenCopy}
          onClick={() => chosenCopy && (previewCopyId === chosenCopy.id ? projects.endPreview() : void projects.previewCopy(chosenCopy.id))}
        >
          {chosenCopy && previewCopyId === chosenCopy.id ? 'Stop looking' : 'Look at this copy'}
        </button>
        <span className="footer-spacer" />
        {blocked ? null : (
          <button type="button" className="btn" data-testid="copy-keep-saved" onClick={() => void projects.keepSavedVersion()}>
            Keep the saved version
          </button>
        )}
        <button type="button" className="btn" data-testid="copy-decide-later" onClick={() => projects.decideLater()}>
          Decide later
        </button>
        <button
          type="button"
          className="btn is-primary recovery-restore"
          data-testid="copy-restore"
          disabled={!chosenCopy}
          onClick={() => chosenCopy && void projects.restoreCopy(chosenCopy.id)}
        >
          Restore
        </button>
      </footer>
    </Frame>
  );
}

function RecoveryRow(props: { entry: RecoveryEntry; name: string; newest: boolean; checked: boolean; onPick: () => void }) {
  const { entry } = props;
  const isSaved = entry.kind === 'saved';
  return (
    <li>
      <button
        type="button"
        role="radio"
        aria-checked={props.checked}
        className={`copy-row${props.checked ? ' is-checked' : ''}`}
        data-testid={isSaved ? 'saved-row' : 'copy-row'}
        onClick={props.onPick}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const list = e.currentTarget.closest('ul');
            const items = list ? Array.from(list.querySelectorAll<HTMLButtonElement>('[role="radio"]')) : [];
            const next = items[(items.indexOf(e.currentTarget) + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
            next?.focus();
            next?.click();
          }
        }}
      >
        <span className="copy-name">
          {props.name}
          {isSaved ? ' (saved file)' : ''}
        </span>
        <span className="copy-meta">
          {isSaved ? 'Saved' : 'Autosaved'} {formatWhen(entry.time)}
          {props.newest ? ' · Newest' : ''}
        </span>
      </button>
      {isSaved ? null : (
        <button
          type="button"
          className="icon-only copy-delete"
          aria-label={`Delete the unsaved copy of ${props.name} from ${formatWhen(entry.time)}`}
          data-testid="copy-delete"
          onClick={() => projects.askDeleteCopy(entry.copy.id)}
        >
          ⌫
        </button>
      )}
    </li>
  );
}

function describeCopy(copy: RecoveryCandidate): string {
  const features = copy.project.document.features.length;
  const parts = features === 0 ? 'no features' : countWords(features, 'feature', 'features');
  return `${copy.project.document.name}: ${parts}. ${copy.source === 'journal' ? 'Kept when the page was left.' : 'Autosaved while it was open.'}`;
}

// ---------- Questions ----------

function QuestionDialog() {
  const dialog = useProjectState((s) => s.dialog);
  const name = useStore(modelling.store, (s) => s.document.name);
  if (!dialog) return null;

  if (dialog.kind === 'history') {
    return (
      <Frame title="Save anyway?" titleId="question-title" modal testId="history-dialog" initialFocus=".is-primary" onEscape={() => projects.closeDialog()}>
        <div className="dialog-body">
          <p className="dialog-lead">There is no room to keep the previous version. Save anyway?</p>
          <p className="dialog-note">Without it, the replaced version is not kept as history. The new version is saved either way.</p>
        </div>
        <footer className="dialog-footer">
          <span className="footer-spacer" />
          <button type="button" className="btn" onClick={() => projects.closeDialog()}>
            Cancel
          </button>
          <button type="button" className="btn is-primary" data-testid="history-save-anyway" onClick={() => void projects.saveAnyway()}>
            Save anyway
          </button>
        </footer>
      </Frame>
    );
  }

  if (dialog.kind === 'sketch') {
    return (
      <Frame title="Finish the sketch first?" titleId="question-title" modal testId="sketch-dialog" initialFocus="[data-testid='sketch-question-finish']" onEscape={() => projects.resolveSketch('cancel')}>
        <div className="dialog-body">
          <p className="dialog-lead">
            The sketch on screen has changes that are not in the project yet. Switching now would drop them. Finish the sketch first, discard its changes, or keep sketching.
          </p>
        </div>
        <footer className="dialog-footer">
          <button type="button" className="btn" data-testid="sketch-question-keep" onClick={() => projects.resolveSketch('cancel')}>
            Keep sketching
          </button>
          <span className="footer-spacer" />
          <button type="button" className="btn is-danger" data-testid="sketch-question-discard" onClick={() => void projects.resolveSketch('discard')}>
            Discard sketch
          </button>
          <button type="button" className="btn is-primary" data-testid="sketch-question-finish" onClick={() => void projects.resolveSketch('finish')}>
            Finish sketch and continue
          </button>
        </footer>
      </Frame>
    );
  }

  if (dialog.kind === 'delete-copy') {
    return (
      <Frame title="Delete this unsaved copy?" titleId="question-title" modal testId="delete-copy-dialog" initialFocus="[data-testid='delete-copy-cancel']" onEscape={() => projects.closeDialog()}>
        <div className="dialog-body">
          <p className="dialog-lead">
            The unsaved copy of “{dialog.name}” from {formatWhen(dialog.savedAt)} is removed from this computer. The saved file and the other copies are kept. This cannot be undone.
          </p>
        </div>
        <footer className="dialog-footer">
          <span className="footer-spacer" />
          <button type="button" className="btn" data-testid="delete-copy-cancel" onClick={() => projects.closeDialog()}>
            Cancel
          </button>
          <button type="button" className="btn is-danger" data-testid="delete-copy-confirm" onClick={() => void projects.deleteCopy(dialog.copyId)}>
            Delete copy
          </button>
        </footer>
      </Frame>
    );
  }

  if (dialog.kind === 'delete') {
    return (
      <Frame title={`Delete “${dialog.name}”?`} titleId="question-title" modal testId="delete-dialog" initialFocus="[data-testid='delete-cancel']" onEscape={() => projects.closeDialog()}>
        <div className="dialog-body">
          <p className="dialog-lead">
            The project and its unsaved copies are removed from this computer. This cannot be undone.
            {dialog.current ? ' The project is open in this tab, so another project will open in its place.' : ''}
          </p>
        </div>
        <footer className="dialog-footer">
          <span className="footer-spacer" />
          <button type="button" className="btn" data-testid="delete-cancel" onClick={() => projects.closeDialog()}>
            Cancel
          </button>
          <button type="button" className="btn is-danger" data-testid="delete-confirm" onClick={() => void projects.deleteProject(dialog.id)}>
            Delete project
          </button>
        </footer>
      </Frame>
    );
  }

  // Unsaved work before a switch.
  if (dialog.kind !== 'unsaved') return null;
  const kept = dialog.protection === 'kept';
  return (
    <Frame title={`Save changes to “${name}”?`} titleId="question-title" modal testId="unsaved-dialog" initialFocus=".is-primary" onEscape={() => projects.closeDialog()}>
      <div className="dialog-body">
        <p className="dialog-lead">
          {kept
            ? 'Your changes are kept on this computer. Save them now, or continue and review them later.'
            : 'These changes are not protected: browser storage cannot keep them. Save now, download the project file, or discard the changes.'}
        </p>
      </div>
      <footer className="dialog-footer">
        <button type="button" className="btn" onClick={() => void projects.resolveUnsaved('cancel')}>
          Cancel
        </button>
        {kept ? (
          <button type="button" className="btn" data-testid="unsaved-keep" onClick={() => void projects.resolveUnsaved('keep')}>
            Continue without saving
          </button>
        ) : (
          <>
            <button type="button" className="btn" onClick={() => void projects.resolveUnsaved('download')}>
              Download file
            </button>
            <button type="button" className="btn is-danger" data-testid="unsaved-discard" onClick={() => void projects.resolveUnsaved('discard')}>
              Discard changes and continue
            </button>
          </>
        )}
        <button type="button" className="btn is-primary" data-testid="unsaved-save" onClick={() => void projects.resolveUnsaved('save')}>
          Save and continue
        </button>
      </footer>
    </Frame>
  );
}

// ---------- Notices ----------

const ACTION_LABEL: Record<NoticeAction, string> = {
  retry: 'Try again',
  'make-copy': 'Make a copy',
  download: 'Download project file',
  new: 'New project',
  open: 'Open another project',
  'review-copies': 'Review copies',
  'edit-here': 'Edit here',
};

function runAction(action: NoticeAction): void {
  switch (action) {
    case 'retry':
      void projects.retry();
      return;
    case 'make-copy':
      void projects.makeCopy();
      return;
    case 'download':
      projects.downloadFile();
      return;
    case 'new':
      void projects.newProject();
      return;
    case 'open':
      projects.openDialog();
      return;
    case 'review-copies':
      projects.openRecovery();
      return;
    case 'edit-here':
      void projects.editHere();
      return;
  }
}

/** Messages that need the user: a banner strip over the top of the viewport. Each one has a way forward. */
export function ProjectNotices() {
  const notices = useProjectState((s) => s.notices);
  const mode = useProjectState((s) => s.mode);
  const protectionNotice: Notice | null =
    mode === 'readOnly'
      ? { id: -1, tone: 'warn', text: 'This project is open in another tab, so this tab cannot save it. Make a copy to keep your changes here.', actions: ['make-copy'] }
      : null;
  const all = protectionNotice ? [protectionNotice, ...notices] : notices;
  // A live region that is always there: a notice that is added or removed is announced from it, as well as by its own role.
  const latest = all.length > 0 ? all[all.length - 1]!.text : '';
  return (
    <>
      <div role="status" aria-live="polite" className="sr-only" data-testid="project-notice-live">
        {latest}
      </div>
      {all.length === 0 ? null : (
        <div className="project-notices" role="region" aria-label="Project messages">
          {all.map((n) => (
            <NoticeCard key={n.id} notice={n} />
          ))}
        </div>
      )}
    </>
  );
}

/** One notice. A plain confirmation leaves by itself; the timer waits while the pointer or the keyboard focus is on it. */
function NoticeCard({ notice: n }: { notice: Notice }) {
  const [held, setHeld] = useState(false);
  const ms = autoDismissMs(n);
  useEffect(() => {
    if (ms === null || held) return;
    const timer = window.setTimeout(() => projects.dismissNotice(n.id), ms);
    return () => window.clearTimeout(timer);
  }, [ms, held, n.id]);
  return (
    <div
      className={`project-notice is-${n.tone}`}
      role={n.tone === 'error' ? 'alert' : 'status'}
      data-testid="project-notice"
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHeld(false);
      }}
    >
      <p>{n.text}</p>
      <div className="notice-actions">
        {n.actions.map((a) => (
          <button key={a} type="button" className="btn" onClick={() => runAction(a)}>
            {ACTION_LABEL[a]}
          </button>
        ))}
        {n.id >= 0 ? (
          <button type="button" className="icon-only" aria-label="Dismiss message" onClick={() => projects.dismissNotice(n.id)}>
            ×
          </button>
        ) : null}
      </div>
    </div>
  );
}

// ---------- Version history ----------

function VersionsDialog() {
  const dialog = useProjectState((s) => s.dialog);
  if (dialog?.kind !== 'versions') return null;
  const versions = dialog.versions;
  const label = (origin: 'autosave' | 'file') => (origin === 'file' ? 'Saved file' : 'Autosave');
  return (
    <Frame title="Version history" titleId="versions-title" modal testId="versions-dialog" initialFocus="[data-testid='versions-close']" onEscape={() => projects.closeDialog()}>
      <div className="dialog-body">
        {versions === null ? (
          <p className="dialog-lead">Loading the saved versions…</p>
        ) : versions.length === 0 && dialog.irRevisions === 0 ? (
          <p className="dialog-lead" data-testid="versions-empty">No earlier versions are kept for this project yet.</p>
        ) : versions.length === 0 ? null : (
          <ul className="project-list" aria-label="Saved versions">
            {versions.map((v) => (
              <li key={v.seq} className="project-row" data-testid={`version-row-${v.seq}`}>
                <span className="project-row-name">{new Date(v.savedAt).toLocaleString()}</span>
                <span className="muted">{label(v.origin)}</span>
                <button type="button" className="btn" data-testid={`version-open-${v.seq}`} onClick={() => void projects.restoreVersion(v.seq)}>
                  Open as new project
                </button>
              </li>
            ))}
          </ul>
        )}
        {versions !== null && dialog.irRevisions > 0 ? (
          <>
            <h3 className="dialog-subtitle">Earlier model revisions, newest first</h3>
            <ul className="project-list" aria-label="Earlier model revisions">
              {Array.from({ length: dialog.irRevisions }, (_, i) => (
                <li key={i} className="project-row" data-testid={`ir-row-${i}`}>
                  <span className="project-row-name">Model revision {dialog.irRevisions - i}</span>
                  <button type="button" className="btn" data-testid={`ir-open-${i}`} onClick={() => void projects.restoreIrRevision(i)}>
                    Open as new project
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        {dialog.error ? (
          <p className="field-error" role="alert" data-testid="versions-error">
            {dialog.error}
          </p>
        ) : null}
      </div>
      <footer className="dialog-footer">
        <span className="footer-spacer" />
        <button type="button" className="btn" data-testid="versions-close" onClick={() => projects.closeDialog()}>
          Close
        </button>
      </footer>
    </Frame>
  );
}
