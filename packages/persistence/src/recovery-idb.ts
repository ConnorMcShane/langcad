// IndexedDB RecoveryStore. Database "<name>-recovery", version 1.
//
//   versions   key: seq (auto)   index byProject   one record per autosaved version
//   damaged    key: seq (auto)   index byProject   unreadable copies, kept for the user
//   meta       key: projectId                       last explicit save's revision and checksum
//
// Every write is one transaction. Autosave's stale check and its write happen in one transaction,
// so two connections cannot replace a newer version with an older one.

import { type DBSchema, type IDBPDatabase, openDB } from 'idb';
import { PersistenceError, toPersistenceError } from './result';
import type { DamagedRecord, ProjectMeta, RecoveryStore, VersionRecord } from './recovery-store';

interface RecoverySchema extends DBSchema {
  versions: { key: number; value: VersionRecord & { seq?: number }; indexes: { byProject: string } };
  damaged: { key: number; value: DamagedRecord & { seq?: number }; indexes: { byProject: string } };
  meta: { key: string; value: ProjectMeta };
}

const DB_VERSION = 1;

/** Opens the recovery database. Rejects with BLOCKED as soon as an upgrade is blocked by another tab. */
export function openRecoveryDatabase(dbName: string): Promise<IndexedDbRecoveryStore> {
  return new Promise<IndexedDbRecoveryStore>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (!settled) {
        settled = true;
        fn();
      }
    };
    let opening: Promise<IDBPDatabase<RecoverySchema>>;
    try {
      opening = openDB<RecoverySchema>(`${dbName}-recovery`, DB_VERSION, {
        upgrade(db) {
          const versions = db.createObjectStore('versions', { keyPath: 'seq', autoIncrement: true });
          versions.createIndex('byProject', 'projectId');
          const damaged = db.createObjectStore('damaged', { keyPath: 'seq', autoIncrement: true });
          damaged.createIndex('byProject', 'projectId');
          db.createObjectStore('meta', { keyPath: 'projectId' });
        },
        blocked() {
          finish(() => reject(new PersistenceError('BLOCKED', 'the recovery database cannot upgrade while another tab has it open', true)));
        },
        blocking(_currentVersion, _blockedVersion, event) {
          // Another tab needs to upgrade: close this connection so it can. Later calls fail with UNAVAILABLE.
          (event.target as IDBDatabase).close();
        },
      });
    } catch (err) {
      reject(toPersistenceError(err));
      return;
    }
    opening.then(
      (db) => {
        if (settled) {
          db.close();
          return;
        }
        settled = true;
        resolve(new IndexedDbRecoveryStore(db));
      },
      (err: unknown) => finish(() => reject(toPersistenceError(err))),
    );
  });
}

export class IndexedDbRecoveryStore implements RecoveryStore {
  constructor(private readonly db: IDBPDatabase<RecoverySchema>) {}

  async addVersion(rec: VersionRecord, keep: number): Promise<boolean> {
    const tx = this.db.transaction(['versions'], 'readwrite');
    const store = tx.objectStore('versions');
    const index = store.index('byProject');
    const newest = await index.openCursor(rec.projectId, 'prev');
    if (newest && newest.value.revision >= rec.revision) {
      await tx.done;
      return false;
    }
    await store.add({ ...rec });
    const keys = await index.getAllKeys(rec.projectId);
    for (const key of keys.slice(0, Math.max(0, keys.length - keep))) await store.delete(key);
    await tx.done;
    return true;
  }

  async versionsNewestFirst(projectId: string): Promise<VersionRecord[]> {
    const out: VersionRecord[] = [];
    const tx = this.db.transaction(['versions'], 'readonly');
    let cursor = await tx.objectStore('versions').index('byProject').openCursor(projectId, 'prev');
    while (cursor) {
      const { projectId: p, revision, savedAt, text } = cursor.value;
      out.push({ projectId: p, revision, savedAt, text });
      cursor = await cursor.continue();
    }
    await tx.done;
    return out;
  }

  async highestVersionRevision(projectId: string): Promise<number | null> {
    const cursor = await this.db.transaction('versions').store.index('byProject').openCursor(projectId, 'prev');
    return cursor ? cursor.value.revision : null;
  }

  async pruneVersions(projectId: string, keep: number): Promise<number> {
    const tx = this.db.transaction(['versions'], 'readwrite');
    const store = tx.objectStore('versions');
    const keys = await store.index('byProject').getAllKeys(projectId);
    const drop = keys.slice(0, Math.max(0, keys.length - keep));
    for (const key of drop) await store.delete(key);
    await tx.done;
    return drop.length;
  }

  async addDamaged(rec: DamagedRecord): Promise<boolean> {
    const tx = this.db.transaction(['damaged'], 'readwrite');
    const store = tx.objectStore('damaged');
    const existing = await store.index('byProject').getAll(rec.projectId);
    if (existing.some((d) => d.digest === rec.digest)) {
      await tx.done;
      return false;
    }
    await store.add({ ...rec });
    await tx.done;
    return true;
  }

  async damaged(projectId?: string): Promise<DamagedRecord[]> {
    const store = this.db.transaction(['damaged'], 'readonly').objectStore('damaged');
    const rows = projectId === undefined ? await store.getAll() : await store.index('byProject').getAll(projectId);
    return rows.map(({ seq: _seq, ...rest }) => rest);
  }

  async getMeta(projectId: string): Promise<ProjectMeta | undefined> {
    return this.db.get('meta', projectId);
  }

  async setMeta(meta: ProjectMeta): Promise<void> {
    await this.db.put('meta', { ...meta });
  }

  async deleteProject(projectId: string): Promise<void> {
    const tx = this.db.transaction(['versions', 'meta'], 'readwrite');
    const versions = tx.objectStore('versions');
    for (const key of await versions.index('byProject').getAllKeys(projectId)) await versions.delete(key);
    await tx.objectStore('meta').delete(projectId);
    await tx.done;
  }

  async close(): Promise<void> {
    this.db.close();
  }
}
