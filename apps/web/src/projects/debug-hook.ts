// Developer and test hook: window.__sketchProjects. Lets the end-to-end tests set storage faults and damage a saved file
// the way a failing disk would. Not used by the user's workflow. The same controller methods are the app's API.
import { PROJECT_DATABASE_NAME } from '@cad/config';
import type { ProjectController } from './project-controller';
import { storageFaults } from './fault-hook';
import type { StorageErrorCode } from '@cad/persistence';

export function installDebugHook(controller: ProjectController): void {
  const hook = {
    controller,
    /** Fails the next `times` recovery writes with `code` (every write, when times is omitted), then passes again. */
    setStorageFault(code: StorageErrorCode | null, times?: number): void {
      storageFaults.code = code;
      storageFaults.remaining = code !== null && times !== undefined ? times : null;
    },
    /** Replaces the saved file's text with a text that no longer matches its checksum. Returns false when the project is absent. */
    async damageSavedFile(id: string): Promise<boolean> {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(PROJECT_DATABASE_NAME);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        const record = await new Promise<{ id: string; name: string; text: string } | undefined>((resolve, reject) => {
          const req = db.transaction('projects', 'readonly').objectStore('projects').get(id);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        if (!record) return false;
        const text = record.text.replace(/"name": "[^"]*"/, '"name": "Damaged on disk"');
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction('projects', 'readwrite');
          tx.objectStore('projects').put({ ...record, text });
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        return true;
      } finally {
        db.close();
      }
    },
  };
  (window as unknown as { __sketchProjects: typeof hook }).__sketchProjects = hook;
}
