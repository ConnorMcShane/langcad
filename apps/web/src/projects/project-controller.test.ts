// The project controller over the real modelling controller (fake kernel) and the in-memory repository. These are the
// behaviours the user relies on: the first visit, autosave and recovery after a reload, a save that is never silent,
// switching with unsaved work, a second tab, storage that is full or blocked, and a damaged or newer file.
import { afterEach, describe, expect, it } from 'vitest';
import { FakeKernel, FakeSolver } from '@cad/document/testing';
import { FakeClock, MemoryWriterLocks, createMemoryRepository, type MemoryRepositoryHandle } from '@cad/persistence/testing';
import { failure, ok, type ProjectRepository } from '@cad/persistence';
import { createModellingController, type ModellingController } from '../modelling/modelling-controller';
import { createBodyCatalog } from '../viewport/body-catalog';
import { ProjectController } from './project-controller';

const LAST_KEY = 'test.last';

interface Shared {
  readonly repo: MemoryRepositoryHandle;
  readonly locks: MemoryWriterLocks;
  readonly clock: FakeClock;
  readonly last: Map<string, string>;
  readonly downloads: { filename: string; text: string }[];
}

interface Tab {
  readonly controller: ProjectController;
  readonly modelling: ModellingController;
  readonly shared: Shared;
}

const tabs: Tab[] = [];

afterEach(async () => {
  for (const t of tabs.splice(0)) {
    await t.controller.dispose();
    await t.modelling.dispose();
  }
});

function newShared(): Shared {
  return {
    repo: createMemoryRepository(),
    locks: new MemoryWriterLocks(),
    clock: new FakeClock(),
    last: new Map(),
    downloads: [],
  };
}

/** One tab: its own modelling controller and project controller, over the shared stores. */
function tab(shared: Shared, options: { storage?: 'ok' | 'unavailable' } = {}): Tab {
  const modelling = createModellingController({ kernel: new FakeKernel(), solver: new FakeSolver(), catalog: createBodyCatalog() });
  const controller = new ProjectController({
    modelling,
    createRepository: async (): Promise<import('@cad/persistence').Outcome<ProjectRepository>> =>
      options.storage === 'unavailable' ? failure('UNAVAILABLE', 'IndexedDB is not available in this context') : ok(shared.repo.repository),
    locks: shared.locks,
    clock: shared.clock,
    lastProject: {
      get: () => shared.last.get(LAST_KEY) ?? null,
      set: (id) => shared.last.set(LAST_KEY, id),
      clear: () => shared.last.delete(LAST_KEY),
    },
    download: (filename, text) => shared.downloads.push({ filename, text }),
    fileExtension: '.sketch-studio-3d.json',
  });
  const t = { controller, modelling, shared };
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

describe('reload, recovery and restore', () => {
  it('after a reload, the unsaved copy is offered newest first, and restoring it brings the same model back', async () => {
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
    expect(s.dialog).toEqual({ kind: 'recovery' });
    expect(s.copies).toHaveLength(1);
    expect(s.copies[0]!.project.document.name).toBe('Typed but not saved');
    expect(second.modelling.getState().document.name).toBe('Untitled part');

    expect((await second.controller.restoreCopy(s.copies[0]!.id)).ok).toBe(true);
    expect(second.modelling.getState().document.name).toBe('Typed but not saved');
    expect(second.controller.state.dialog).toBeNull();
    await second.controller.flushAutosave();
    expect(second.controller.state.status.text).toBe('Unsaved changes kept on this computer');
  });

  it('keep the saved version removes the copies and opens the saved document', async () => {
    const shared = newShared();
    const first = tab(shared);
    await first.controller.start();
    await edit(first, 'Draft');
    await first.controller.flushAutosave();
    killTab(first);

    const second = tab(shared);
    await second.controller.start();
    expect((await second.controller.keepSavedVersion()).ok).toBe(true);
    expect(second.controller.state.copies).toHaveLength(0);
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
    await shared.repo.projects.saveProject({ ...rec, text: rec.text.replace('"name": "Good"', '"name": "Changed on disk"') });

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
    t.controller.downloadFile();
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

