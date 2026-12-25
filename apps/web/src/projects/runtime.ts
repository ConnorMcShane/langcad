// The project layer of the running app. It is created once, next to the modelling controller, and started by the app shell.
// Browser pieces only: IndexedDB, Web Locks, localStorage, the download link and the page's lifecycle events.
import { CURRENT_PROJECT_STORAGE_KEY, PROJECT_DATABASE_NAME, STORAGE_PREFIX } from '@cad/config';
import { bindPageLifecycle, browserStorageManager, browserWriterLocks, createIndexedDbRepository, systemClock } from '@cad/persistence';
import { ownPartFiles } from '../library/own-parts';
import { attachImportBlobStore, modelling } from '../modelling/runtime';
import { ProjectController } from './project-controller';
import { sketchMode } from '../sketch-mode';

const SEEN_COPIES_STORAGE_PREFIX = `${STORAGE_PREFIX}.seen-copies.v1`;

/** The id of the open project, kept in localStorage. Storage that is blocked reads as nothing, and writes are dropped. */
function lastProjectKey() {
  const read = (): Storage | null => {
    try {
      return globalThis.localStorage ?? null;
    } catch {
      return null;
    }
  };
  return {
    get: (): string | null => {
      try {
        return read()?.getItem(CURRENT_PROJECT_STORAGE_KEY) ?? null;
      } catch {
        return null;
      }
    },
    set: (id: string): void => {
      try {
        read()?.setItem(CURRENT_PROJECT_STORAGE_KEY, id);
      } catch {
        // Blocked storage: the project still opens; a reload starts from the first project instead.
      }
    },
    clear: (): void => {
      try {
        read()?.removeItem(CURRENT_PROJECT_STORAGE_KEY);
      } catch {
        // Nothing to clear.
      }
    },
  };
}

/** Starts a browser download of a text file. */
function download(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Which unsaved copies the user has seen. Kept in localStorage; if it is lost, the copies are offered again, which is safe. */
function seenCopiesKey() {
  const key = SEEN_COPIES_STORAGE_PREFIX;
  const read = (): Set<string> => {
    try {
      return new Set(JSON.parse(globalThis.localStorage?.getItem(key) ?? '[]') as string[]);
    } catch {
      return new Set();
    }
  };
  return {
    has: (copy: string): boolean => read().has(copy),
    add: (copy: string): void => {
      try {
        const seen = read();
        seen.add(copy);
        globalThis.localStorage?.setItem(key, JSON.stringify([...seen].slice(-500)));
      } catch {
        // Blocked storage: the copy is offered again at the next start.
      }
    },
  };
}

export const projects = new ProjectController({
  modelling,
  // An unfinished sketch with work in it is not in the document. The project layer asks before it is dropped.
  sketch: {
    unfinished: () => sketchMode.hasUnsavedWork(),
    finish: () => sketchMode.finish(),
    settled: () => sketchMode.settleFinish(),
    discard: () => sketchMode.cancel(),
  },
  createRepository: async (onNotice) => {
    // The storage fault hook is a test seam: it is not in the production build (import.meta.env.DEV is false there).
    const faults = import.meta.env.DEV ? await import('./fault-hook') : null;
    const wrapRecovery = faults?.wrapRecoveryForFaults;
    // The opening delay is a test seam too, so a test can click while the project is still opening.
    const delay = faults?.openDelayMs() ?? 0;
    if (delay > 0) await new Promise<void>((resolve) => setTimeout(resolve, delay));
    return createIndexedDbRepository({
      dbName: PROJECT_DATABASE_NAME,
      onNotice,
      wrapRecovery,
      keepFiles: ownPartFiles,
    });
  },
  locks: browserWriterLocks(),
  clock: systemClock,
  lastProject: lastProjectKey(),
  seen: seenCopiesKey(),
  storage: browserStorageManager(),
  download,
  bindLifecycle: (controller) => bindPageLifecycle(controller, document, window),
});

/** Imported files are kept in the project's file store. Attached here, once the project layer exists. */
attachImportBlobStore(projects.importBlobStore());

// The status words follow the sketch: a changed sketch open means the plain word "Saved" is not shown.
sketchMode.subscribe(() => projects.refreshStatus());

// The developer and test hook (window.__sketchProjects) exists only in development builds.
if (import.meta.env.DEV) void import('./debug-hook').then((hook) => hook.installDebugHook(projects));
