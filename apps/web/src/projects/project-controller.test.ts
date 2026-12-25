// The project controller over the real modelling controller (fake kernel) and the in-memory repository. These are the
// behaviours the user relies on: the first visit, autosave and recovery after a reload, a save that is never silent,
// switching with unsaved work, a second tab, storage that is full or blocked, and a damaged or newer file.
import { afterEach, describe, expect, it } from 'vitest';
import { FakeKernel, FakeSolver } from '@cad/document/testing';
import { FakeClock, MemoryWriterLocks, createMemoryRepository, type MemoryRepositoryHandle } from '@cad/persistence/testing';
import { addFeature, DocumentStore, parseProject, serializeProject, type ModelDocument, type SketchFeature } from '@cad/document';
import { readFileSync } from 'node:fs';
import { emptyDocument, failure, ok, readProjectText, type Outcome, type ProjectRepository, type StorageErrorCode, type WriteToken } from '@cad/persistence';
import { createModellingController } from '../modelling/modelling-controller';
import type { ModellingController } from '../modelling/modelling-types';
import { createBodyCatalog } from '../viewport/body-catalog';
import { ProjectController } from './project-controller';

const LAST_KEY = 'test.last';

interface Shared {
  readonly repo: MemoryRepositoryHandle;
  readonly locks: MemoryWriterLocks;
  readonly clock: FakeClock;
  readonly last: Map<string, string>;
  readonly downloads: { filename: string; text: string }[];
  /** Copies the user has seen (shared by every tab of the browser, as localStorage is). */
  readonly seen: Set<string>;
}

/** Test control of the repository seen by one tab: a gate on opens, and failures of the next opens. */
interface Gate {
  /** When set, every open waits for it. */
  delayOpen: Promise<void> | null;
  /** Resolves when an open has reached the gate. */
  arrived: { promise: Promise<void>; resolve: () => void };
  /** The next N opens fail with failCode, then pass. */
  failOpen: number;
  failCode: StorageErrorCode;
}

interface Tab {
  readonly controller: ProjectController;
  readonly modelling: ModellingController;
  readonly shared: Shared;
  readonly gate: Gate;
  /** Calls to writeJournal (the synchronous journal) made by this tab. */
  readonly journal: { count: number };
}

interface TabOptions {
  storage?: 'ok' | 'unavailable';
  /** Replaces the database opening, for slow and blocked starts. Receives this tab's repository. */
  createRepository?: (base: ProjectRepository) => Promise<Outcome<ProjectRepository>>;
  /** The synchronous journal limit, in characters. Default: the controller's. */
  journalLimit?: number;
  /** A sketch in progress: its work is not in the document until it is finished. */
  sketch?: FakeSketch;
}

/** The fake of the sketch host: open with work, finishing may fail, and each call is counted. */
interface FakeSketch {
  open: boolean;
  finishOk: boolean;
  finished: number;
  discarded: number;
  unfinished(): boolean;
  finish(): Promise<boolean>;
  discard(): void;
  settled?(): Promise<void>;
}

function fakeSketch(open = false, finishOk = true): FakeSketch {
  const sketch: FakeSketch = {
    open,
    finishOk,
    finished: 0,
    discarded: 0,
    unfinished: () => sketch.open,
    finish: async () => {
      sketch.finished++;
      if (sketch.finishOk) sketch.open = false;
      return sketch.finishOk;
    },
    discard: () => {
      sketch.discarded++;
      sketch.open = false;
    },
  };
  return sketch;
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

/** Waits (in small steps) until the check holds. Fails the test when it does not hold in time. */
async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !check(); i++) await new Promise((r) => setTimeout(r, 0));
  expect(check()).toBe(true);
}

/** Wraps a repository: opens pass through the gate and the failure count; journal writes are counted. */
function gatedRepository(base: ProjectRepository, gate: Gate, journal: { count: number }): ProjectRepository {
  return new Proxy(base, {
    get(target, prop) {
      if (prop === 'open') {
        return async (id: string, token?: WriteToken) => {
          gate.arrived.resolve();
          if (gate.failOpen > 0) {
            gate.failOpen--;
            return failure(gate.failCode, 'an injected failure, once');
          }
          if (gate.delayOpen) await gate.delayOpen;
          return target.open(id, token);
        };
      }
      if (prop === 'writeJournal') {
        return (...args: Parameters<ProjectRepository['writeJournal']>) => {
          journal.count++;
          return target.writeJournal(...args);
        };
      }
      const value: unknown = Reflect.get(target, prop, target);
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
}

/** The checksum of what the model shows now (the same canonical checksum the saved file carries). */
function modelChecksum(t: Tab): string {
  const parsed = readProjectText(t.modelling.documentSource().serialize('2026-01-01T00:00:00.000Z'));
  if (!parsed.ok) throw new Error('the model does not serialise');
  return parsed.value.checksum;
}

/** When Saved is shown, the model must equal the file stored for the open project. Checked against the store. */
async function expectSavedHonest(t: Tab): Promise<void> {
  if (t.controller.state.status.kind !== 'saved') return;
  const id = t.controller.state.projectId;
  if (!id) throw new Error('Saved is shown with no project open');
  const stored = await t.shared.repo.repository.open(id);
  expect(stored.ok, 'the open project can be read').toBe(true);
  if (!stored.ok) return;
  expect(stored.value.saved.status).toBe('ok');
  if (stored.value.saved.status === 'ok') {
    // A file that is not solved, or is an older version, is saved as it opens: the model is then the file as the app solves it.
    const solved = await openedChecksumOf(stored.value.saved.text);
    expect([stored.value.saved.project.checksum, solved], 'Saved, but the model differs from the saved file').toContain(modelChecksum(t));
  }
}

/** The checksum of a file as the app opens it: loaded, sketches solved, older versions migrated, then serialised. */
async function openedChecksumOf(text: string): Promise<string> {
  const store = new DocumentStore({ kernel: new FakeKernel(), solver: new FakeSolver(), document: parseProject(text).document });
  await store.load(text);
  const parsed = readProjectText(store.serialize('2026-01-01T00:00:00.000Z'));
  return parsed.ok ? parsed.value.checksum : '';
}

const tabs: Tab[] = [];

afterEach(async () => {
  for (const t of tabs.splice(0)) {
    await t.controller.dispose();
    await t.modelling.dispose();
  }
});

function newShared(): Shared {
  // The clock starts at the time the test files are stamped with, so the copies made later are not older than the file.
  const clock = new FakeClock();
  clock.advance(Date.parse('2026-01-01T00:00:00.000Z'));
  return {
    repo: createMemoryRepository(),
    locks: new MemoryWriterLocks(),
    clock,
    last: new Map(),
    downloads: [],
    seen: new Set(),
  };
}

/** One tab: its own modelling controller and project controller, over the shared stores. */
function tab(shared: Shared, options: TabOptions = {}): Tab {
  const modelling = createModellingController({ kernel: new FakeKernel(), solver: new FakeSolver(), catalog: createBodyCatalog() });
  const gate: Gate = { delayOpen: null, arrived: deferred(), failOpen: 0, failCode: 'UNAVAILABLE' };
  const journal = { count: 0 };
  const base = gatedRepository(shared.repo.repository, gate, journal);
  const controller = new ProjectController({
    modelling,
    createRepository: async (): Promise<Outcome<ProjectRepository>> => {
      if (options.createRepository) return options.createRepository(base);
      return options.storage === 'unavailable' ? failure('UNAVAILABLE', 'IndexedDB is not available in this context') : ok(base);
    },
    locks: shared.locks,
    clock: shared.clock,
    ...(options.sketch ? { sketch: options.sketch } : {}),
    lastProject: {
      get: () => shared.last.get(LAST_KEY) ?? null,
      set: (id) => shared.last.set(LAST_KEY, id),
      clear: () => shared.last.delete(LAST_KEY),
    },
    download: (filename, text) => shared.downloads.push({ filename, text }),
    fileExtension: '.sketch-studio-3d.json',
    seen: { has: (key) => shared.seen.has(key), add: (key) => void shared.seen.add(key) },
    journalLimit: options.journalLimit,
  });
  const t: Tab = { controller, modelling, shared, gate, journal };
  tabs.push(t);
  return t;
}

/** A tab that closed or crashed: its writer lock is released by the browser, and it no longer runs. */
function killTab(t: Tab): void {
  t.shared.locks.held.clear();
}

async function edit(t: Tab, name: string): Promise<void> {
  await t.modelling.edit('Rename', (doc) => ({ ...doc, name }));
}

describe('first visit and the saved state', () => {
  it('starts an untitled project that is saved at once, and remembers it', async () => {
    const t = tab(newShared());
    await t.controller.start();
    const s = t.controller.state;
    expect(s.mode).toBe('writer');
    expect(s.status.text).toBe('Saved');
    expect(s.projectId).not.toBeNull();
    expect(t.shared.last.get(LAST_KEY)).toBe(s.projectId);
    expect(t.modelling.getState().document.name).toBe('Untitled part');
  });

  it('an edit is kept on this computer after autosave, and an explicit save makes it Saved and renames the record', async () => {
    const t = tab(newShared());
    await t.controller.start();
    await edit(t, 'Bracket');
    expect(t.controller.state.status.text).toBe('Saving');
    await t.controller.flushAutosave();
    expect(t.controller.state.status.text).toBe('Unsaved changes kept on this computer');
    expect(await t.controller.save()).toBe(true);
    expect(t.controller.state.status.text).toBe('Saved');
    const rec = await t.shared.repo.projects.loadProject(t.controller.state.projectId!);
    expect(rec?.name).toBe('Bracket');
  });

  it('leaving the page does not warn when the edit is kept, and warns when it is not', async () => {
    const shared = newShared();
    const t = tab(shared);
    await t.controller.start();
    expect(t.controller.leaveRisk()).toBe(false);
    await edit(t, 'Plate');
    // Journal write works: the edit is kept in localStorage, so no warning.
    expect(t.controller.leaveRisk()).toBe(false);
    shared.repo.journalFault.failWrites = true;
    expect(t.controller.leaveRisk()).toBe(true);
  });
});

describe('the leave guard while the project is still opening', () => {
  it('a blank document that nobody has touched is not at risk, before the first start finishes', () => {
    // A reload during "Opening": the page has not loaded any project yet, and nothing is typed. No prompt.
    const t = tab(newShared());
    expect(t.controller.state.mode).toBe('starting');
    expect(t.controller.leaveRisk()).toBe(false);
  });

  it('work typed before the first start finishes waits for the opening; once applied it is at risk, and is still asked about', async () => {
    // A change made during the opening is not applied until the project is open, so the opened project is never
    // replaced under it (P3-12). Until then nothing is at risk; once applied, it is kept by the journal, and the guard
    // applies when the journal fails.
    const t = tab(newShared());
    const started = t.controller.start();
    const typed = edit(t, 'Typed too early');
    expect(t.controller.leaveRisk()).toBe(false);
    await started;
    await typed;
    expect(t.modelling.getState().document.name).toBe('Typed too early');
    // Kept in the journal, so no warning; a failing journal makes it at risk, and the user is asked.
    expect(t.controller.leaveRisk()).toBe(false);
    t.shared.repo.journalFault.failWrites = true;
    expect(t.controller.leaveRisk()).toBe(true);
  });
});

describe('reload, recovery and restore', () => {
  it('after a reload, the unsaved work is there again with no question, still not saved, and the saved version stays in reach', async () => {
    const shared = newShared();
    const first = tab(shared);
    await first.controller.start();
    await edit(first, 'Typed but not saved');
    await first.controller.flushAutosave();
    killTab(first);

    const second = tab(shared);
    await second.controller.start();
    const s = second.controller.state;
    expect(s.mode).toBe('writer');
    expect(s.dialog).toBeNull();
    expect(s.copies).toHaveLength(1);
    expect(s.copies[0]!.project.document.name).toBe('Typed but not saved');
    expect(second.modelling.getState().document.name).toBe('Typed but not saved');
    expect(s.dirty).toBe(true);
    expect(s.notices.at(-1)).toMatchObject({ tone: 'info', actions: ['review-copies'] });
    await second.controller.flushAutosave();
    expect(second.controller.state.status.text).toBe('Unsaved changes kept on this computer');
    killTab(second);

    // Closed again without a change: the same work is there once more, and from it the saved version can be opened.
    const third = tab(shared);
    await third.controller.start();
    expect(third.modelling.getState().document.name).toBe('Typed but not saved');
    expect((await third.controller.keepSavedVersion()).ok).toBe(true);
    expect(third.modelling.getState().document.name).toBe('Untitled part');
    await third.controller.dispose();

    // The saved version was chosen, so it stays: also against the copy that was made of the work while it was open.
    const fourth = tab(shared);
    await fourth.controller.start();
    expect(fourth.modelling.getState().document.name).toBe('Untitled part');
    expect(fourth.controller.state.status.text).toBe('Saved');
    expect(fourth.controller.state.copies.length).toBeGreaterThan(0);
  });

  it('keep the saved version removes nothing: the copies stay in the menu, and the saved document opens', async () => {
    const shared = newShared();
    const first = tab(shared);
    await first.controller.start();
    await edit(first, 'Draft');
    await first.controller.flushAutosave();
    killTab(first);

    const second = tab(shared);
    await second.controller.start();
    expect((await second.controller.keepSavedVersion()).ok).toBe(true);
    expect(second.controller.state.copies).toHaveLength(1);
    expect(second.modelling.getState().document.name).toBe('Untitled part');
    expect(second.controller.state.status.text).toBe('Saved');
  });

  it('decide later keeps the copy and offers it again from the menu', async () => {
    const shared = newShared();
    const first = tab(shared);
    await first.controller.start();
    await edit(first, 'Later');
    await first.controller.flushAutosave();
    killTab(first);

    const second = tab(shared);
    await second.controller.start();
    second.controller.decideLater();
    expect(second.controller.state.dialog).toBeNull();
    expect(second.controller.state.notices.at(-1)?.text).toContain('unsaved copy is kept');
    second.controller.openRecovery();
    expect(second.controller.state.dialog).toEqual({ kind: 'recovery' });
  });
});

describe('switching projects', () => {
  it('asks before leaving unsaved work, and keeps that work as a copy when the user continues without saving', async () => {
    const shared = newShared();
    const t = tab(shared);
    await t.controller.start();
    const first = t.controller.state.projectId!;
    await edit(t, 'Work in progress');
    await t.controller.flushAutosave();

    await t.controller.newProject();
    expect(t.controller.state.dialog).toMatchObject({ kind: 'unsaved', protection: 'kept' });
    expect(t.controller.state.projectId).toBe(first);

    await t.controller.resolveUnsaved('keep');
    expect(t.controller.state.projectId).not.toBe(first);
    expect(t.modelling.getState().document.name).toBe('Untitled part');
    const opened = await shared.repo.repository.open(first);
    expect(opened.ok && opened.value.copies.length).toBe(1);
  });

  it('switching to a saved project loads its own model and undo starts fresh', async () => {
    const shared = newShared();
    const t = tab(shared);
    await t.controller.start();
    const a = t.controller.state.projectId!;
    await edit(t, 'Alpha');
    await t.controller.save();
    await t.controller.newProject();
    await edit(t, 'Beta');
    await t.controller.save();
    expect(t.modelling.getState().document.name).toBe('Beta');
    await t.controller.openProject(a);
    expect(t.controller.state.projectId).toBe(a);
    expect(t.modelling.getState().document.name).toBe('Alpha');
    expect(t.modelling.getState().canUndo).toBe(false);
  });

  it('loading the sample into a project with work refuses, and the work stays', async () => {
    const t = tab(newShared());
    await t.controller.start();
    await t.modelling.loadSample();
    expect(t.modelling.getState().document.features.length).toBeGreaterThan(0);
    const before = t.modelling.getState().document.features.length;
    expect(await t.modelling.loadSample()).toBe(false);
    expect(t.modelling.getState().document.features.length).toBe(before);
  });
});

describe('history and storage states', () => {
  it('HISTORY_UNAVAILABLE asks, and Save anyway saves without the previous version', async () => {
    const t = tab(newShared());
    await t.controller.start();
    await edit(t, 'Plate');
    expect(await t.controller.save()).toBe(true);
    await edit(t, 'Plate 2');
    t.shared.repo.faulty.failWith = 'QUOTA_EXCEEDED';
    expect(await t.controller.save()).toBe(false);
    expect(t.controller.state.dialog).toEqual({ kind: 'history', target: null });
    expect(await t.controller.saveAnyway()).toBe(true);
    expect(t.controller.state.dialog).toBeNull();
    expect(t.controller.state.status.text).toBe('Saved');
    t.shared.repo.faulty.failWith = null;
    const rec = await t.shared.repo.projects.loadProject(t.controller.state.projectId!);
    expect(rec?.name).toBe('Plate 2');
  });

  it('a full browser storage says so, and the status is Not protected', async () => {
    const t = tab(newShared());
    await t.controller.start();
    t.shared.repo.faulty.failWith = 'QUOTA_EXCEEDED';
    await edit(t, 'Full');
    await t.controller.flushAutosave();
    expect(t.controller.state.status.text).toBe('Not protected: browser storage is full.');
    expect(t.controller.state.notices.some((n) => n.actions.includes('download'))).toBe(true);
    t.shared.repo.faulty.failWith = null;
    await t.controller.flushAutosave();
    expect(t.controller.state.status.text).toBe('Unsaved changes kept on this computer');
  });

  it('browser storage that is blocked opens unprotected, with a way forward and a leave warning', async () => {
    const t = tab(newShared(), { storage: 'unavailable' });
    await t.controller.start();
    expect(t.controller.state.mode).toBe('unprotected');
    expect(t.controller.state.status.text).toContain('Not protected: this browser does not allow saving here');
    expect(t.controller.state.storageAvailable).toBe(false);
    await edit(t, 'Only here');
    expect(t.controller.leaveRisk()).toBe(true);
    expect((await t.controller.save())).toBe(false);
  });
});

describe('two tabs', () => {
  it('the second tab is read-only, says so, and makes a copy that it can save', async () => {
    const shared = newShared();
    const first = tab(shared);
    await first.controller.start();
    const second = tab(shared);
    await second.controller.start();
    expect(second.controller.state.mode).toBe('readOnly');
    expect(second.controller.state.status.text).toBe('Read-only: open in another tab');
    await edit(second, 'Edited here');
    expect(second.controller.state.status.text).toBe('Not protected: this project is open in another tab.');
    expect(await second.controller.save()).toBe(false);
    expect(await second.controller.makeCopy()).toBe(true);
    expect(second.controller.state.mode).toBe('writer');
    expect(second.modelling.getState().document.name).toBe('Edited here (copy)');
    await second.controller.flushAutosave();
    expect(second.controller.state.status.text).toBe('Saved');
  });
});

describe('damaged and newer files', () => {
  it('a damaged saved file blocks the project and offers a way forward', async () => {
    const shared = newShared();
    const first = tab(shared);
    await first.controller.start();
    const id = first.controller.state.projectId!;
    await edit(first, 'Good');
    await first.controller.save();
    killTab(first);
    const rec = (await shared.repo.projects.loadProject(id))!;
    await shared.repo.projects.saveProject({ ...rec, text: rec.text.replace('Good', 'Changed on disk') });

    const second = tab(shared);
    await second.controller.start();
    expect(second.controller.state.mode).toBe('blocked');
    expect(second.controller.state.status.text).toBe('Not protected: the saved file cannot be read.');
    expect(second.controller.state.notices.at(-1)?.actions).toContain('open');
    expect(second.controller.leaveRisk()).toBe(false);
  });

  it('a file from a newer version is refused, and nothing is changed', async () => {
    const shared = newShared();
    const first = tab(shared);
    await first.controller.start();
    const id = first.controller.state.projectId!;
    await first.controller.save();
    killTab(first);
    const rec = (await shared.repo.projects.loadProject(id))!;
    const future = JSON.parse(rec.text) as Record<string, unknown>;
    future.formatVersion = 999;
    await shared.repo.projects.saveProject({ ...rec, text: JSON.stringify(future) });

    const second = tab(shared);
    await second.controller.start();
    expect(second.controller.state.mode).toBe('blocked');
    expect(second.controller.state.notices.at(-1)?.text).toContain('newer version');
  });

  it('importing a damaged file says so, and opens nothing', async () => {
    const t = tab(newShared());
    await t.controller.start();
    const before = t.controller.state.projectId;
    await t.controller.importFile('{"not": "a project"');
    expect(t.controller.state.projectId).toBe(before);
    expect(t.controller.state.notices.at(-1)?.text).toContain('damaged');
  });
});

describe('download and import', () => {
  it('a download is named from the project and carries the configured extension, and imports back', async () => {
    const shared = newShared();
    const t = tab(shared);
    await t.controller.start();
    await edit(t, 'Bracket: v2');
    await t.controller.downloadFile();
    const [file] = shared.downloads;
    expect(file?.filename).toBe('Bracket- v2.sketch-studio-3d.json');
    await t.controller.importFile(file!.text);
    // The open project has unsaved work, so the question comes first. Continuing keeps that work as a copy.
    expect(t.controller.state.dialog).toMatchObject({ kind: 'unsaved', protection: 'kept' });
    await t.controller.resolveUnsaved('keep');
    expect(t.controller.state.mode).toBe('writer');
    expect(t.modelling.getState().document.name).toBe('Bracket: v2');
    expect(t.controller.state.dialog).toBeNull();
  });
});

describe('deleting and renaming', () => {
  it('deleting the open project opens another one; renaming a closed project rewrites its file', async () => {
    const shared = newShared();
    const t = tab(shared);
    await t.controller.start();
    const first = t.controller.state.projectId!;
    await t.controller.newProject();
    const second = t.controller.state.projectId!;
    expect(second).not.toBe(first);
    expect(await t.controller.deleteProject(second)).toBe(true);
    expect(t.controller.state.projectId).toBe(first);
    expect((await shared.repo.repository.list()).ok).toBe(true);

    await t.controller.newProject();
    const third = t.controller.state.projectId!;
    // The first project is closed now, so its file is rewritten with the new name.
    expect((await t.controller.renameProject(first, 'Renamed')).ok).toBe(true);
    const rec = await shared.repo.projects.loadProject(first);
    expect(rec?.name).toBe('Renamed');
    await t.controller.openProject(first);
    expect(t.modelling.getState().document.name).toBe('Renamed');
    expect(third).not.toBe(first);
  });

  it('a name that is empty is refused with the reason', async () => {
    const t = tab(newShared());
    await t.controller.start();
    const r = await t.controller.renameCurrent('   ');
    expect(r.ok).toBe(false);
    expect(t.modelling.getState().document.name).toBe('Untitled part');
  });
});


describe('review: copies, the saved file, switching, storage and files', () => {
  it('keeping the saved version removes nothing: the copies stay in the menu, are not offered again, and are still kept', async () => {
    const shared = newShared();
    const first = tab(shared);
    await first.controller.start();
    await edit(first, 'Bracket');
    await first.controller.flushAutosave();
    killTab(first);

    const second = tab(shared);
    await second.controller.start();
    expect(second.modelling.getState().document.name).toBe('Bracket');
    await second.controller.keepSavedVersion();
    expect(second.controller.state.dialog).toBeNull();
    expect(second.controller.state.copies).toHaveLength(1);
    const stored = await shared.repo.repository.open(second.controller.state.projectId!);
    expect(stored.ok && stored.value.copies).toHaveLength(1);
    await second.controller.dispose();

    const third = tab(shared);
    await third.controller.start();
    expect(third.controller.state.dialog).toBeNull();
    expect(third.modelling.getState().document.name).toBe('Untitled part');
    expect(third.controller.state.copies).toHaveLength(1);
    third.controller.openRecovery();
    expect(third.controller.state.dialog?.kind).toBe('recovery');
  });

  it('keeping the saved version opens the file as it is now, and shows Saved only when the model equals it', async () => {
    const shared = newShared();
    const first = tab(shared);
    await first.controller.start();
    await edit(first, 'First');
    await first.controller.flushAutosave();
    killTab(first);

    const second = tab(shared);
    await second.controller.start();
    second.controller.decideLater();
    await edit(second, 'Second');
    expect(await second.controller.save()).toBe(true);
    await edit(second, 'Third');
    second.controller.openRecovery();
    await second.controller.keepSavedVersion();
    expect(second.modelling.getState().document.name).toBe('Second');
    expect(second.controller.state.status.text).toBe('Saved');
    await expectSavedHonest(second);
  });

  it('an edit made while a switch is running is refused, and the target project is shown when it opens', async () => {
    const shared = newShared();
    const t = tab(shared);
    await t.controller.start();
    await edit(t, 'Alpha');
    expect(await t.controller.save()).toBe(true);
    const alpha = t.controller.state.projectId!;
    await t.controller.newProject();

    const release = deferred();
    t.gate.delayOpen = release.promise;
    t.gate.arrived = deferred();
    const switching = t.controller.openProject(alpha);
    await t.gate.arrived.promise;
    expect(await t.modelling.edit('Rename', (doc) => ({ ...doc, name: 'Ignored' }))).toBe(false);
    expect(t.modelling.getState().error?.message ?? '').toMatch(/paused|opening/i);
    release.resolve();
    t.gate.delayOpen = null;
    await switching;
    expect(t.modelling.getState().document.name).toBe('Alpha');
    expect(await t.modelling.edit('Rename', (doc) => ({ ...doc, name: 'After' }))).toBe(true);
  });

  it('if the target cannot be opened, the project that was open comes back exactly as it was, still protected', async () => {
    const shared = newShared();
    const t = tab(shared);
    await t.controller.start();
    await edit(t, 'Alpha');
    await t.controller.save();
    const alpha = t.controller.state.projectId!;
    await t.controller.newProject();
    await edit(t, 'Beta');
    const before = modelChecksum(t);

    t.gate.failOpen = 1;
    await t.controller.openProject(alpha);
    expect(t.controller.state.dialog?.kind).toBe('unsaved');
    await t.controller.resolveUnsaved('keep');
    expect(modelChecksum(t)).toBe(before);
    expect(t.modelling.getState().document.name).toBe('Beta');
    expect(t.controller.state.mode).toBe('writer');
    expect(t.controller.state.status.text).not.toBe('Saved');
    expect(t.controller.state.notices.some((n) => /back/.test(n.text))).toBe(true);
    await t.controller.flushAutosave();
    expect(t.controller.state.status.text).toBe('Unsaved changes kept on this computer');
  });

  it('a feature dialog that is open refuses the switch, and its preview is not discarded', async () => {
    const shared = newShared();
    const t = tab(shared);
    await t.controller.start();
    await edit(t, 'Alpha');
    await t.controller.save();
    const alpha = t.controller.state.projectId!;
    await t.controller.newProject();
    const beta = t.controller.state.projectId;
    await t.modelling.preview('New extrude', (doc) => ({ ...doc, name: 'Previewed' }));

    await t.controller.openProject(alpha);
    expect(t.controller.state.projectId).toBe(beta);
    expect(t.controller.state.dialog).toBeNull();
    expect(t.controller.state.notices.some((n) => /dialog/i.test(n.text))).toBe(true);
    expect(t.modelling.getState().preview).not.toBeNull();
  });

  it('one failed write is retried by autosave, and the user sees no error for it', async () => {
    const shared = newShared();
    const t = tab(shared);
    await t.controller.start();
    shared.repo.faulty.failWith = 'QUOTA_EXCEEDED';
    shared.repo.faulty.failNext = 1;
    await edit(t, 'Once');
    await t.controller.flushAutosave();
    expect(shared.repo.faulty.failNext).toBe(0);
    expect(t.controller.state.status.text).toBe('Unsaved changes kept on this computer');
    expect(t.controller.state.notices.some((n) => /storage is full/.test(n.text))).toBe(false);
  });

  it('a failure that persists is shown with a way forward, and clears when storage works again', async () => {
    const shared = newShared();
    const t = tab(shared);
    await t.controller.start();
    shared.repo.faulty.failWith = 'QUOTA_EXCEEDED';
    shared.repo.faulty.failNext = 1000;
    await edit(t, 'Persistent');
    await t.controller.flushAutosave();
    expect(t.controller.state.status.text).toBe('Not protected: browser storage is full.');
    shared.repo.faulty.failWith = null;
    shared.repo.faulty.failNext = 0;
    await t.controller.flushAutosave();
    expect(t.controller.state.status.text).toBe('Unsaved changes kept on this computer');
  });

  it('a start that is slow says so, and recovers by itself when it succeeds late', async () => {
    const shared = newShared();
    const late = deferred();
    const t = tab(shared, {
      createRepository: async (base) => {
        await late.promise;
        return ok(base);
      },
    });
    const starting = t.controller.start();
    await until(() => t.controller.state.busy);
    shared.clock.advance(2500);
    expect(t.controller.state.status.text).toMatch(/Still opening/);
    late.resolve();
    await starting;
    expect(t.controller.state.status.text).toBe('Saved');
    expect(t.controller.state.mode).toBe('writer');
  });

  it('a database that is blocked says another tab holds it, and Retry starts again', async () => {
    const shared = newShared();
    let attempts = 0;
    const t = tab(shared, {
      createRepository: async (base) => {
        attempts++;
        return attempts === 1 ? failure('BLOCKED', 'the database did not open in time') : ok(base);
      },
    });
    await t.controller.start();
    expect(t.controller.state.mode).toBe('unprotected');
    expect(t.controller.state.status.text).toMatch(/another tab holds the project database/);
    expect(t.controller.state.notices.some((n) => n.actions.includes('retry'))).toBe(true);
    await t.controller.retry();
    expect(attempts).toBe(2);
    expect(t.controller.state.mode).toBe('writer');
  });

  it('a blocked database is tried again by itself, so an open that succeeds late recovers', async () => {
    const shared = newShared();
    let attempts = 0;
    const t = tab(shared, {
      createRepository: async (base) => {
        attempts++;
        return attempts === 1 ? failure('BLOCKED', 'the database did not open in time') : ok(base);
      },
    });
    await t.controller.start();
    expect(t.controller.state.mode).toBe('unprotected');
    shared.clock.advance(5000);
    await until(() => t.controller.state.mode === 'writer');
    expect(attempts).toBe(2);
  });

  it('when the last project has gone, that is said, and a new untitled project is started', async () => {
    const shared = newShared();
    shared.last.set(LAST_KEY, 'gone-project');
    const t = tab(shared);
    await t.controller.start();
    expect(t.controller.state.projectId).not.toBe('gone-project');
    expect(t.controller.state.notices.some((n) => /no longer/.test(n.text))).toBe(true);
  });

  it('a file with a __proto__, constructor or prototype key is refused in plain words, and nothing changes', async () => {
    const shared = newShared();
    const t = tab(shared);
    await t.controller.start();
    const before = t.controller.state.projectId;
    const valid = serializeProject(emptyDocument('imported', 'Imported'), '2026-01-01T00:00:00.000Z');
    const hostile = valid.replace('{', '{"__proto__": {"polluted": true}, ');
    await t.controller.importFile(hostile);
    expect(t.controller.state.projectId).toBe(before);
    expect(t.controller.state.notices.some((n) => /not allowed/.test(n.text))).toBe(true);
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });

  it('an edit is journaled at once when the document is small, before autosave runs', async () => {
    const shared = newShared();
    const t = tab(shared);
    await t.controller.start();
    const before = t.journal.count;
    await edit(t, 'Quick');
    expect(t.journal.count).toBeGreaterThan(before);
  });

  it('above the synchronous journal limit, an edit waits for autosave, as before', async () => {
    const shared = newShared();
    const t = tab(shared, { journalLimit: 10 });
    await t.controller.start();
    const before = t.journal.count;
    await edit(t, 'Larger than ten characters');
    expect(t.journal.count).toBe(before);
  });

  it('a copy is deleted only on its own confirmation, and the other copies stay', async () => {
    const shared = newShared();
    const one = tab(shared);
    await one.controller.start();
    await edit(one, 'One');
    await one.controller.flushAutosave();
    killTab(one);
    const two = tab(shared);
    await two.controller.start();
    two.controller.decideLater();
    await edit(two, 'Two');
    await two.controller.flushAutosave();
    killTab(two);

    const third = tab(shared);
    await third.controller.start();
    const copies = third.controller.state.copies;
    expect(copies).toHaveLength(2);
    third.controller.askDeleteCopy(copies[0]!.id);
    expect(third.controller.state.dialog).toMatchObject({ kind: 'delete-copy', copyId: copies[0]!.id });
    expect((await third.controller.deleteCopy(copies[0]!.id)).ok).toBe(true);
    // The work that is open is kept as a copy of its own by now.
    const left = third.controller.state.copies.map((c) => c.id);
    expect(left).toContain(copies[1]!.id);
    expect(left).not.toContain(copies[0]!.id);
  });

  it('when the writing tab closes, a reading tab offers Edit here, which opens the newest saved version', async () => {
    const shared = newShared();
    const writer = tab(shared);
    await writer.controller.start();
    await edit(writer, 'Bracket');
    await writer.controller.save();
    const reader = tab(shared);
    await reader.controller.start();
    expect(reader.controller.state.mode).toBe('readOnly');

    await writer.controller.dispose();
    shared.clock.advance(2500);
    await until(() => reader.controller.state.notices.some((n) => n.actions.includes('edit-here')));
    await reader.controller.editHere();
    expect(reader.controller.state.mode).toBe('writer');
    expect(reader.modelling.getState().document.name).toBe('Bracket');
  });

  it('the Saved status is shown only when the model equals the saved file, after every kind of transition', async () => {
    const shared = newShared();
    const t = tab(shared);
    await t.controller.start();
    await expectSavedHonest(t);
    await edit(t, 'One');
    await expectSavedHonest(t);
    await t.controller.save();
    await expectSavedHonest(t);
    const one = t.controller.state.projectId!;
    await t.controller.newProject();
    await expectSavedHonest(t);
    await edit(t, 'Two');
    await t.controller.save();
    await expectSavedHonest(t);
    await t.controller.openProject(one);
    await expectSavedHonest(t);
    await edit(t, 'Three');
    await t.controller.save();
    await t.controller.makeCopy();
    await expectSavedHonest(t);
    await t.controller.importFile(serializeProject(emptyDocument('imported', 'Imported'), '2026-01-01T00:00:00.000Z'));
    await expectSavedHonest(t);
    await t.controller.renameProject(one, 'Renamed');
    await expectSavedHonest(t);
    await t.controller.deleteProject(one);
    await expectSavedHonest(t);
  });
});

describe('review: an unfinished sketch', () => {
  it('is not in the saved file: saving keeps the finished model, and the status does not say plain Saved', async () => {
    const shared = newShared();
    const sketch = fakeSketch(true);
    const t = tab(shared, { sketch });
    await t.controller.start();
    await edit(t, 'Finished');
    await t.controller.save();
    // The finished document is saved, but the open sketch is not: the word "Saved" alone would say otherwise.
    expect(t.controller.state.status.text).toBe('Saved, except the open sketch');
    expect(t.controller.isDirty()).toBe(false);
    const stored = await shared.repo.repository.open(t.controller.state.projectId!);
    expect(stored.ok && stored.value.saved.status === 'ok' && stored.value.saved.text.includes('Finished')).toBe(true);
    expect(sketch.open).toBe(true);
    sketch.open = false;
    t.controller.refreshStatus();
    expect(t.controller.state.status.text).toBe('Saved');
  });

  it('asks before a switch drops it, and cancelling keeps the sketch and the project', async () => {
    const shared = newShared();
    const sketch = fakeSketch(true);
    const t = tab(shared, { sketch });
    await t.controller.start();
    const id = t.controller.state.projectId;
    await t.controller.newProject();
    expect(t.controller.state.dialog?.kind).toBe('sketch');
    expect(t.controller.state.projectId).toBe(id);
    await t.controller.resolveSketch('cancel');
    expect(t.controller.state.dialog).toBeNull();
    expect(t.controller.state.projectId).toBe(id);
    expect(sketch.open).toBe(true);
    expect(sketch.discarded + sketch.finished).toBe(0);
  });

  it('a save started while the sketch is being finished waits for the finish: the file holds the finished model and says Saved', async () => {
    const shared = newShared();
    const finishing = deferred();
    let running: Promise<void> = Promise.resolve();
    let t!: Tab;
    const sketch = fakeSketch(true);
    sketch.settled = () => running;
    sketch.finish = async () => {
      sketch.finished++;
      running = finishing.promise.then(async () => {
        await t.modelling.edit('Edit sketch', (doc) => ({ ...doc, name: 'Sketched' }));
        sketch.open = false;
      });
      await running;
      return true;
    };
    t = tab(shared, { sketch });
    await t.controller.start();
    const finish = sketch.finish();
    const save = t.controller.save();
    // The finish ends after the save has had its turn: a save that does not wait takes its copy of the model first.
    await new Promise((r) => setTimeout(r, 0));
    finishing.resolve();
    expect(await save).toBe(true);
    expect(await finish).toBe(true);
    t.controller.refreshStatus();
    expect(t.controller.state.status.text).toBe('Saved');
    expect(t.controller.isDirty()).toBe(false);
    const stored = await shared.repo.repository.open(t.controller.state.projectId!);
    expect(stored.ok && stored.value.saved.status === 'ok' && stored.value.saved.project.document.name === 'Sketched').toBe(true);
  });

  it('finish: the sketch is finished first, then the switch goes on', async () => {
    const shared = newShared();
    const sketch = fakeSketch(true);
    const t = tab(shared, { sketch });
    await t.controller.start();
    const id = t.controller.state.projectId;
    await t.controller.newProject();
    await t.controller.resolveSketch('finish');
    expect(sketch.finished).toBe(1);
    expect(t.controller.state.projectId).not.toBe(id);
    expect(t.controller.state.dialog).toBeNull();
  });

  it('discard: the sketch is dropped only after the user chose it, then the switch goes on', async () => {
    const shared = newShared();
    const sketch = fakeSketch(true);
    const t = tab(shared, { sketch });
    await t.controller.start();
    const id = t.controller.state.projectId;
    await t.controller.newProject();
    expect(sketch.discarded).toBe(0);
    await t.controller.resolveSketch('discard');
    expect(sketch.discarded).toBe(1);
    expect(t.controller.state.projectId).not.toBe(id);
  });

  it('a sketch that cannot be finished stops the switch and says why', async () => {
    const shared = newShared();
    const sketch = fakeSketch(true, false);
    const t = tab(shared, { sketch });
    await t.controller.start();
    const id = t.controller.state.projectId;
    await t.controller.newProject();
    await t.controller.resolveSketch('finish');
    expect(t.controller.state.projectId).toBe(id);
    expect(sketch.open).toBe(true);
    expect(t.controller.state.notices.some((n) => /could not be finished/.test(n.text))).toBe(true);
  });

  it('a reload with an unfinished sketch is a risk; a closed sketch is not', async () => {
    const shared = newShared();
    const sketch = fakeSketch(true);
    const t = tab(shared, { sketch });
    await t.controller.start();
    expect(t.controller.leaveRisk()).toBe(true);
    sketch.open = false;
    expect(t.controller.leaveRisk()).toBe(false);
  });

  it('with an unsaved document too, the sketch is asked about first, then the unsaved work', async () => {
    const shared = newShared();
    const sketch = fakeSketch(true);
    const t = tab(shared, { sketch });
    await t.controller.start();
    const id = t.controller.state.projectId;
    await edit(t, 'Dirty');
    await t.controller.newProject();
    expect(t.controller.state.dialog?.kind).toBe('sketch');
    await t.controller.resolveSketch('discard');
    expect(t.controller.state.dialog?.kind).toBe('unsaved');
    expect(t.controller.state.projectId).toBe(id);
    await t.controller.resolveUnsaved('keep');
    expect(t.controller.state.projectId).not.toBe(id);
  });
});

describe('review: work made while the project could not be opened', () => {
  it('Try again keeps that work as its own project and does not load the saved one over it', async () => {
    const shared = newShared();
    const writer = tab(shared);
    await writer.controller.start();
    await edit(writer, 'Earlier');
    await writer.controller.save();
    const earlierId = writer.controller.state.projectId;
    let refuse = true;
    const t = tab(shared, { createRepository: async (base) => (refuse ? failure('UNAVAILABLE', 'refused for a test') : ok(base)) });
    await t.controller.start();
    expect(t.controller.state.mode).toBe('unprotected');
    await edit(t, 'Typed while unprotected');
    refuse = false;
    await t.controller.retry();
    expect(t.controller.state.mode).toBe('writer');
    expect(t.modelling.getState().document.name).toBe('Typed while unprotected');
    expect(t.controller.state.projectId).not.toBe(earlierId);
    expect(t.controller.state.dirty).toBe(false);
    expect(t.controller.state.notices.some((n) => /its own project/.test(n.text))).toBe(true);
    const listed = await shared.repo.repository.list();
    expect(listed.ok && listed.value.some((p) => p.id === earlierId)).toBe(true);
  });

  it('the automatic retry of a blocked start keeps that work the same way', async () => {
    const shared = newShared();
    const writer = tab(shared);
    await writer.controller.start();
    await edit(writer, 'Earlier');
    await writer.controller.save();
    let blocked = true;
    const t = tab(shared, { createRepository: async (base) => (blocked ? failure('BLOCKED', 'held by another tab') : ok(base)) });
    await t.controller.start();
    await edit(t, 'Auto kept');
    blocked = false;
    shared.clock.advance(5000);
    await until(() => t.controller.state.mode === 'writer');
    expect(t.modelling.getState().document.name).toBe('Auto kept');
  });
});

/**
 * INT-37: opening a file never marks it unsaved, whatever its stored positions. The file's sketch is a plate with a hole
 * sized by the parameter gap (20 mm); a file that stores the hole at 12 mm is not solved, the one the app saves is.
 */
function plateFile(holeX: number): string {
  type Ent = SketchFeature['entities'][number];
  type Con = SketchFeature['constraints'][number];
  const ents: Ent[] = [
    { id: 'ep1', kind: 'point', x: -30, y: -24 },
    { id: 'ep2', kind: 'point', x: 30, y: -24 },
    { id: 'ep3', kind: 'point', x: 30, y: 24 },
    { id: 'ep4', kind: 'point', x: -30, y: 24 },
    { id: 'e1', kind: 'line', start: 'ep1', end: 'ep2' },
    { id: 'e2', kind: 'line', start: 'ep2', end: 'ep3' },
    { id: 'e3', kind: 'line', start: 'ep3', end: 'ep4' },
    { id: 'e4', kind: 'line', start: 'ep4', end: 'ep1' },
    { id: 'hc', kind: 'point', x: holeX, y: 0 },
    { id: 'hole', kind: 'circle', center: 'hc', radius: 5 },
  ];
  const cons: Con[] = [
    { id: 'kh1', enabled: true, constraint: { kind: 'horizontal', line: 'e1' } },
    { id: 'kv2', enabled: true, constraint: { kind: 'vertical', line: 'e2' } },
    { id: 'kh3', enabled: true, constraint: { kind: 'horizontal', line: 'e3' } },
    { id: 'kv4', enabled: true, constraint: { kind: 'vertical', line: 'e4' } },
    { id: 'kgap', enabled: true, constraint: { kind: 'distanceToLine', a: { entity: 'hc', point: 'self' }, line: 'e4', value: { expr: 'gap' } } },
  ];
  const base: ModelDocument = { ...emptyDocument('int37-plate', 'INT-37 plate'), parameters: [{ id: 'gap', name: 'gap', kind: 'length', expr: '20 mm', scope: { kind: 'global' } }] } as ModelDocument;
  const doc = addFeature(base, { id: 's1', name: 'Sketch 1', kind: 'sketch', suppressed: false, plane: { kind: 'origin', plane: 'XY' }, entities: ents, constraints: cons });
  return serializeProject(doc, '2026-01-01T00:00:00.000Z');
}

const V1_SAMPLE = readFileSync(new URL('../../../../packages/document/tests/fixtures/v1-sample.json', import.meta.url), 'utf8');

/** Opens a file in a new project, lets autosave settle, and checks that it reads as saved and unchanged. */
async function storedText(t: Tab): Promise<string | null> {
  const stored = await t.shared.repo.repository.open(t.controller.state.projectId!);
  return stored.ok && stored.value.saved.status === 'ok' ? stored.value.saved.text : null;
}

async function openedAsSaved(t: Tab, text: string): Promise<void> {
  await t.controller.importFile(text);
  const afterImport = await storedText(t);
  await t.controller.flushAutosave();
  expect(t.controller.state.status.kind, 'an opened file reads as saved').toBe('saved');
  expect(t.controller.state.dirty).toBe(false);
  expect(t.journal.count, 'opening writes no journal copy').toBe(0);
  // A plain open does not rewrite the file: autosave has nothing to save.
  expect(await storedText(t), 'the stored file is not rewritten by opening').toBe(afterImport);
}

describe('opening a file is not an unsaved change', () => {
  const cases: [string, () => string][] = [
    ['a file whose stored positions are not the solved ones', () => plateFile(-18)],
    ['a file that is solved (the app saves this one)', () => plateFile(-10)],
    ['an older format version (v1), read and migrated', () => V1_SAMPLE],
  ];
  for (const [name, text] of cases) {
    it(`${name}: opened and left alone reads Saved, and no copy is made`, async () => {
      const shared = newShared();
      const t = tab(shared);
      await t.controller.start();
      await openedAsSaved(t, text());
      await expectSavedHonest(t);
    });

    it(`${name}: a real edit marks it unsaved, and undo back to the opened state reads Saved again`, async () => {
      const shared = newShared();
      const t = tab(shared);
      await t.controller.start();
      await openedAsSaved(t, text());
      await edit(t, 'Edited');
      await t.controller.flushAutosave();
      expect(t.controller.state.dirty, 'an edit is unsaved').toBe(true);
      expect(t.controller.state.status.kind).not.toBe('saved');
      await t.modelling.undo();
      await t.controller.flushAutosave();
      expect(t.controller.state.status.kind, 'undo back to the opened state').toBe('saved');
      expect(t.controller.state.dirty).toBe(false);
      await expectSavedHonest(t);
    });

    it(`${name}: after a reload, no unsaved copy is offered for the plain open`, async () => {
      const shared = newShared();
      const first = tab(shared);
      await first.controller.start();
      await openedAsSaved(first, text());
      await first.controller.flushAutosave();
      killTab(first);
      const second = tab(shared);
      await second.controller.start();
      expect(second.controller.state.copies, 'no copy from a plain open').toHaveLength(0);
      expect(second.controller.state.dialog?.kind).not.toBe('recovery');
      expect(second.controller.state.status.kind).toBe('saved');
    });
  }
});

