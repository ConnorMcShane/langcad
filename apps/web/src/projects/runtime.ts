// The project layer of the running app. It is created once, next to the modelling controller, and started by the app shell.
// Browser pieces only: IndexedDB, Web Locks, localStorage, the download link and the page's lifecycle events.
import { CURRENT_PROJECT_STORAGE_KEY, PROJECT_DATABASE_NAME } from '@cad/config';
import { bindPageLifecycle, browserStorageManager, browserWriterLocks, createIndexedDbRepository, systemClock } from '@cad/persistence';
import { modelling } from '../modelling/runtime';
import { ProjectController } from './project-controller';
import { wrapRecoveryForFaults } from './fault-hook';
import { installDebugHook } from './debug-hook';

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

export const projects = new ProjectController({
  modelling,
  createRepository: (onNotice) =>
    createIndexedDbRepository({
      dbName: PROJECT_DATABASE_NAME,
      onNotice,
      wrapRecovery: wrapRecoveryForFaults,
    }),
  locks: browserWriterLocks(),
  clock: systemClock,
  lastProject: lastProjectKey(),
  storage: browserStorageManager(),
  download,
  bindLifecycle: (controller) => bindPageLifecycle(controller, document, window),
});

installDebugHook(projects);
