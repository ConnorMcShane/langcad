// Test-only page for the persistence e2e tests. It wires the real IndexedDB repository, Web Locks
// and autosave to a DocumentStore (with the test kernel), and exposes the operations as
// window.harness. Not part of the app.
import { DocumentStore, type ModelDocument } from '@cad/document';
import { FakeKernel, FakeSolver } from '@cad/document/testing';
import {
  AutosaveController,
  browserWriterLocks,
  createIndexedDbRepository,
  emptyDocument,
  ProjectSession,
  requestPersistentStorage,
  systemClock,
  type ProjectRepository,
} from '../src/index';
import { openDB } from 'idb';

const DB_NAME = 'persistence-e2e';

interface Current {
  readonly session: ProjectSession;
  readonly store: DocumentStore;
  /** Null for a read-only session: only the writer autosaves. */
  readonly controller: AutosaveController | null;
  readonly projectId: string;
}

let repo: ProjectRepository | null = null;
let current: Current | null = null;

function describeError(e: { code: string; message: string; retryable?: boolean }) {
  return { ok: false, code: e.code, message: e.message, retryable: e.retryable ?? false };
}

async function init() {
  const r = await createIndexedDbRepository({ dbName: DB_NAME });
  if (!r.ok) return describeError(r.error);
  const ready = await r.value.ready();
  if (!ready.ok) return describeError(ready.error);
  repo = r.value;
  return { ok: true };
}

function needRepo(): ProjectRepository {
  if (!repo) throw new Error('call init first');
  return repo;
}

async function create(name: string) {
  const r = await needRepo().create(name);
  return r.ok ? { ok: true, id: r.value.id, name: r.value.name, sizeBytes: r.value.sizeBytes } : describeError(r.error);
}

async function list() {
  const r = await needRepo().list();
  return r.ok ? { ok: true, projects: r.value } : describeError(r.error);
}

/**
 * Opens a project as the writer, or read-only when another tab has it. With `useRecovery`, the
 * newest readable autosave is loaded instead of the saved file, and autosave resumes from it.
 */
async function open(projectId: string, useRecovery = false) {
  const session = await ProjectSession.open({ repository: needRepo(), projectId, locks: browserWriterLocks(), clock: systemClock });
  if (!session.ok) return describeError(session.error);
  const opened = session.value.opened;
  const loadedText =
    useRecovery && opened.recovery
      ? opened.recovery.text
      : opened.saved.status === 'ok'
        ? opened.saved.text
        : null;
  const store = new DocumentStore({
    kernel: new FakeKernel(),
    solver: new FakeSolver(),
    document: emptyDocument(projectId, 'loading'),
  });
  if (loadedText !== null) await store.load(loadedText);
  let controller: AutosaveController | null = null;
  if (session.value.writable) {
    const attached = await session.value.attach(store, {
      clean: !(useRecovery && opened.recovery),
      debounceMs: 200,
      maxDelayMs: 1000,
    });
    if (!attached.ok) return describeError(attached.error);
    controller = attached.value;
  }
  current = { session: session.value, store, controller, projectId };
  return {
    ok: true,
    mode: session.value.mode,
    saved: opened.saved.status === 'ok' ? { status: 'ok', name: opened.saved.project.document.name } : { status: 'unreadable', code: opened.saved.error.code },
    recovery: opened.recovery ? { revision: opened.recovery.revision, name: opened.recovery.project.document.name, reason: opened.recovery.reason } : null,
    unreadableVersions: opened.unreadableVersions.map((v) => ({ revision: v.revision, code: v.error.code })),
    notes: opened.notes,
    loadedName: store.document.name,
  };
}

function needCurrent(): Current {
  if (!current) throw new Error('no project is open in this page');
  return current;
}

async function rename(name: string) {
  await needCurrent().store.transact('Rename project', 'user', (draft) => {
    draft.name = name;
  });
  return { ok: true, revision: needCurrent().store.revision };
}

async function autosaveState() {
  const c = needCurrent().controller;
  if (!c) return { status: 'readOnly' };
  const s = c.current;
  return s.status === 'failed' ? { status: s.status, code: s.reason.code } : { status: s.status, revision: s.revision };
}

async function flush() {
  const c = needCurrent().controller;
  if (!c) return { status: 'readOnly' };
  const s = await c.flush();
  return s.status === 'failed' ? { status: s.status, code: s.reason.code } : { status: s.status, revision: s.revision };
}

async function save() {
  const r = await needCurrent().session.save();
  return r.ok ? { ok: true, sizeBytes: r.value.sizeBytes } : describeError(r.error);
}

function documentJson(): string {
  return JSON.stringify(needCurrent().store.document as ModelDocument);
}

async function close() {
  if (!current) return { ok: true };
  const c = current;
  current = null;
  const r = await c.session.close();
  return r.ok ? { ok: true } : describeError(r.error);
}

/** Changes the newest autosaved version on disk so its checksum no longer matches. */
async function corruptNewestVersion(projectId: string): Promise<number> {
  const db = await openDB(`${DB_NAME}-recovery`);
  try {
    const tx = db.transaction('versions', 'readwrite');
    const cursor = await tx.objectStore('versions').index('byProject').openCursor(projectId, 'prev');
    if (!cursor) throw new Error('no autosaved version to corrupt');
    const revision = cursor.value.revision as number;
    await cursor.update({ ...cursor.value, text: cursor.value.text.replace(/"name": "[^"]*"/, '"name": "Corrupted on disk"') });
    await tx.done;
    return revision;
  } finally {
    db.close();
  }
}

async function damagedCount(projectId: string) {
  const r = await needRepo().damagedCopies(projectId);
  return r.ok ? r.value.length : -1;
}

async function exportFile(projectId: string) {
  const r = await needRepo().exportFile(projectId);
  return r.ok ? { ok: true, filename: r.value.filename, text: r.value.text } : describeError(r.error);
}

async function importFile(text: string, name?: string) {
  const r = await needRepo().importFile(text, name === undefined ? {} : { name });
  return r.ok ? { ok: true, id: r.value.id, name: r.value.name } : describeError(r.error);
}

async function persistence() {
  const r = await requestPersistentStorage();
  return r.ok ? { ok: true, status: r.value } : describeError(r.error);
}

const harness = {
  init,
  create,
  list,
  open,
  rename,
  autosaveState,
  flush,
  save,
  documentJson,
  close,
  corruptNewestVersion,
  damagedCount,
  exportFile,
  importFile,
  persistence,
};

(window as unknown as { harness: typeof harness }).harness = harness;
