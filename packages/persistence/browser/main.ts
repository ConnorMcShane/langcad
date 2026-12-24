// Test-only page for the persistence e2e tests. It wires the real IndexedDB repository, Web Locks,
// localStorage journal and autosave to a DocumentStore (with the test kernel), and exposes the
// operations as window.harness. Not part of the app.
import { DocumentStore, type ModelDocument, type Feature } from '@cad/document';
import { FakeKernel, FakeSolver, sampleDocument } from '@cad/document/testing';
import { serializeProject } from '@cad/document';
import {
  AutosaveController,
  browserWriterLocks,
  bindPageLifecycle,
  createIndexedDbRepository,
  emptyDocument,
  localStorageJournal,
  ProjectSession,
  readProjectText,
  requestPersistentStorage,
  systemClock,
  type ProjectRepository,
} from '../src/index';
import { FaultyRecoveryStore } from '../src/testing';
import { issueWriteToken } from '../src/token';
import { openDB } from 'idb';
import type { RecoveryCandidate } from '../src/repository';
import type { WriteToken } from '../src/index';

const DB_NAME = 'persistence-e2e';
const DEBOUNCE_MS = 200;
const MAX_DELAY_MS = 1000;

interface Current {
  readonly session: ProjectSession;
  readonly store: DocumentStore;
  /** Null for a read-only session: only the writer autosaves. */
  readonly controller: AutosaveController | null;
  readonly projectId: string;
  readonly unbind: (() => void) | null;
}

let repo: ProjectRepository | null = null;
let current: Current | null = null;
/** The unsaved copies the current page was offered at open, so a test can recover one by id. */
let offered: readonly RecoveryCandidate[] = [];
/** The fault wrapper around the recovery store, so a test can make autosave and recovery writes fail. */
let faulty: FaultyRecoveryStore | null = null;
/** Revisions for the timing autosaves. They only need to be above this session's earlier autosaves. */
let timingRevision = 1_000_000;

// Whether this page was restored from the back-forward cache. Set on every page load.
(window as unknown as { __restoredFromCache: boolean }).__restoredFromCache = false;
window.addEventListener('pageshow', (event) => {
  (window as unknown as { __restoredFromCache: boolean }).__restoredFromCache = event.persisted;
});

function describeError(e: { code: string; message: string; retryable?: boolean }) {
  return { ok: false, code: e.code, message: e.message, retryable: e.retryable ?? false };
}

async function init() {
  const r = await createIndexedDbRepository({
    dbName: DB_NAME,
    openTimeoutMs: 5000,
    wrapRecovery: (store) => {
      faulty = new FaultyRecoveryStore(store);
      return faulty;
    },
  });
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
 * The writer's page lifecycle is bound, so leaving the page writes the journal.
 */
async function open(projectId: string, useRecovery = false) {
  const session = await ProjectSession.open({ repository: needRepo(), projectId, locks: browserWriterLocks(), clock: systemClock });
  if (!session.ok) return describeError(session.error);
  const opened = session.value.opened;
  const loadedText = useRecovery && opened.recovery ? opened.recovery.text : opened.saved.status === 'ok' ? opened.saved.text : null;
  const store = new DocumentStore({
    kernel: new FakeKernel(),
    solver: new FakeSolver(),
    document: emptyDocument(projectId, 'loading'),
  });
  if (loadedText !== null) await store.load(loadedText);
  let controller: AutosaveController | null = null;
  let unbind: (() => void) | null = null;
  if (session.value.writable) {
    const attached = await session.value.attach(store, { debounceMs: DEBOUNCE_MS, maxDelayMs: MAX_DELAY_MS });
    if (!attached.ok) return describeError(attached.error);
    controller = attached.value;
    unbind = bindPageLifecycle(controller, document, window);
  }
  current = { session: session.value, store, controller, projectId, unbind };
  offered = opened.copies;
  return {
    ok: true,
    mode: session.value.mode,
    saved: opened.saved.status === 'ok' ? { status: 'ok', name: opened.saved.project.document.name } : { status: 'unreadable', code: opened.saved.error.code },
    recovery: opened.recovery ? { revision: opened.recovery.revision, name: opened.recovery.project.document.name, reason: opened.recovery.reason } : null,
    copies: opened.copies.map((c) => ({ id: c.id, name: c.project.document.name, sessionId: c.sessionId, revision: c.revision, savedAt: c.savedAt, source: c.source })),
    journal: opened.journal,
    unreadableVersions: opened.unreadableVersions.map((v) => ({ revision: v.revision, code: v.error.code })),
    notes: opened.notes,
    loadedName: store.document.name,
  };
}

/** Opens the newest readable state: the recovery offer when there is one, otherwise the saved file. */
async function openLatest(projectId: string) {
  const first = await open(projectId, false);
  if (!('recovery' in first) || first.recovery === null) return first;
  await close();
  return open(projectId, true);
}

function needCurrent(): Current {
  if (!current) throw new Error('no project is open in this page');
  return current;
}

/** Edits the model name in the document. Autosaves; nothing is saved explicitly. */
async function editModel(name: string) {
  await needCurrent().store.transact('Edit name', 'user', (draft) => {
    draft.name = name;
  });
  return { ok: true, revision: needCurrent().store.revision };
}

/** Renames the project record. Needs the writer token; a read-only tab gets READ_ONLY. */
async function renameProject(name: string) {
  // A read-only tab has no token (null). The repository refuses it with READ_ONLY.
  const token = needCurrent().session.writeToken as WriteToken;
  const r = await needRepo().rename(token, name);
  return r.ok ? { ok: true, name: r.value.name } : describeError(r.error);
}

/** Deletes the project. Needs the writer token. Closes this page's session on success. */
async function deleteProject() {
  const c = needCurrent();
  const token = c.session.writeToken;
  if (token === null) {
    return { ok: false, code: 'READ_ONLY', message: 'this tab is read-only', retryable: false };
  }
  const r = await needRepo().delete(token);
  if (!r.ok) return describeError(r.error);
  await close();
  return { ok: true };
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

async function save(options?: { replaceWithoutHistory?: boolean }) {
  const r = await needCurrent().session.save(options ?? {});
  return r.ok ? { ok: true, sizeBytes: r.value.sizeBytes, previousVersion: r.value.previousVersion } : describeError(r.error);
}

/** Discards one offered copy by its id. Needs the writer token; the other copies stay. */
async function discardCopy(copyId: string) {
  const token = needCurrent().session.writeToken;
  if (token === null) return { ok: false, code: 'READ_ONLY', message: 'this tab is read-only', retryable: false };
  const r = await needRepo().discardCopy(token, copyId);
  return r.ok ? { ok: true } : describeError(r.error);
}

/** Recovers one offered copy into the open document, as the user does by choosing it. The autosave then stores it. */
async function recoverCopy(copyId: string) {
  const copy = offered.find((c) => c.id === copyId);
  if (!copy) return { ok: false, code: 'NOT_FOUND', message: `no offered copy ${copyId}`, retryable: false };
  const doc = copy.project.document;
  await needCurrent().store.transact('Recover copy', 'user', (draft) => {
    Object.assign(draft, doc);
  });
  return { ok: true, name: needCurrent().store.document.name, revision: needCurrent().store.revision };
}

function documentJson(): string {
  return JSON.stringify(needCurrent().store.document as ModelDocument);
}

async function close() {
  if (!current) return { ok: true };
  const c = current;
  current = null;
  c.unbind?.();
  const r = await c.session.close();
  return r.ok ? { ok: true } : describeError(r.error);
}

/** True when any session's journal slot for the project is in localStorage. */
function journalPresent(projectId: string): boolean {
  const prefix = `sketch-studio-3d.journal.${projectId}.`;
  return Object.keys(localStorage).some((k) => k.startsWith(prefix));
}

/** Makes recovery writes fail with QUOTA_EXCEEDED while on, as a full IndexedDB would. */
function setRecoveryQuota(on: boolean): void {
  if (!faulty) throw new Error('call init first');
  faulty.failWith = on ? 'QUOTA_EXCEEDED' : null;
}

/**
 * Stores autosaves 1..n for a session that is not open in any tab, as a crashed tab leaves them. Every
 * autosave has the same savedAt, so only the session and revision order them.
 */
async function seedDeadSession(projectId: string, sessionId: string, n: number, prefix: string): Promise<void> {
  const token = issueWriteToken(projectId, sessionId);
  for (let r = 1; r <= n; r++) {
    const text = serializeProject(emptyDocument(projectId, `${prefix}${r}`), '2026-01-01T00:00:00.000Z');
    const stored = await needRepo().autosave(token, r, text);
    if (!stored.ok) throw new Error(`seed failed at ${r}: ${stored.error.message}`);
  }
}

/** Leaves an unmoved journal entry for a session that is not open, as a crashed tab's page-leave write does. */
function seedDeadJournal(projectId: string, sessionId: string, revision: number, name: string): string {
  const text = serializeProject(emptyDocument(projectId, name), '2026-01-01T00:00:00.000Z');
  const parsed = readProjectText(text);
  if (!parsed.ok) throw new Error('seed is not a valid project');
  const journal = localStorageJournal();
  if (!journal) throw new Error('no localStorage journal in this page');
  const written = journal.write({ projectId, sessionId, revision, checksum: parsed.value.checksum, savedAt: '2026-01-01T00:00:00.000Z', text });
  if (written !== 'written') throw new Error(`seed journal was ${written}`);
  return written;
}

/** Changes the newest autosaved version on disk so its checksum no longer matches. File copies are skipped. */
async function corruptNewestVersion(projectId: string): Promise<number> {
  const db = await openDB(`${DB_NAME}-recovery`);
  try {
    const tx = db.transaction('versions', 'readwrite');
    let cursor = await tx.objectStore('versions').index('byProject').openCursor(projectId, 'prev');
    while (cursor && cursor.value.origin === 'file') cursor = await cursor.continue();
    if (!cursor) throw new Error('no autosaved version to corrupt');
    const revision = cursor.value.revision as number;
    const text = cursor.value.text as string;
    // The name of the model, in its program (format 3) or in its document (older formats).
    const damaged = text.replace(/model\(\\"[^"\\]*\\"|"name": "[^"]*"/, (m) => (m.startsWith('model') ? 'model(\\"Corrupted on disk\\"' : '"name": "Corrupted on disk"'));
    if (damaged === text) throw new Error('nothing was damaged: the format of the stored text has changed');
    await cursor.update({ ...cursor.value, text: damaged });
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

function restoredFromCache(): boolean {
  return (window as unknown as { __restoredFromCache: boolean }).__restoredFromCache;
}

/**
 * Times the autosave path on this (main) thread for a document with `features` features: serialise,
 * validate (parse and checksum), and the stored write. Nothing is saved explicitly; the autosave
 * version is the one written.
 */
async function timeAutosave(features: number) {
  const c = needCurrent();
  const token = c.session.writeToken;
  if (token === null) return { ok: false, code: 'READ_ONLY', message: 'needs the writer', retryable: false };
  const template = sampleDocument().features.find((f): f is Feature & { kind: 'extrude' } => f.kind === 'extrude');
  if (!template) throw new Error('sample has no extrude feature');
  const base = c.store.document;
  const generated: Feature[] = Array.from({ length: features }, (_, i) => ({ ...template, id: `t${i}`, name: `Timed ${i}` }) as Feature);
  const doc: ModelDocument = { ...base, features: generated };
  const savedAt = new Date().toISOString();

  const t0 = performance.now();
  const text = serializeProject(doc, savedAt);
  const t1 = performance.now();
  const parsed = readProjectText(text);
  const t2 = performance.now();
  timingRevision += 1;
  const stored = await needRepo().autosave(token, timingRevision, text);
  const t3 = performance.now();
  if (!stored.ok) return describeError(stored.error);
  return {
    ok: true,
    features,
    valid: parsed.ok,
    bytes: text.length,
    serializeMs: round(t1 - t0),
    validateMs: round(t2 - t1),
    autosaveMs: round(t3 - t2),
  };
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}

const harness = {
  init,
  create,
  list,
  open,
  openLatest,
  editModel,
  renameProject,
  deleteProject,
  autosaveState,
  flush,
  save,
  discardCopy,
  recoverCopy,
  documentJson,
  close,
  journalPresent,
  corruptNewestVersion,
  setRecoveryQuota,
  seedDeadSession,
  seedDeadJournal,
  damagedCount,
  exportFile,
  importFile,
  persistence,
  restoredFromCache,
  timeAutosave,
};

(window as unknown as { harness: typeof harness }).harness = harness;
