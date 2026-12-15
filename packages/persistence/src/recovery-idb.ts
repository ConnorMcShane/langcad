// IndexedDB RecoveryStore. Database "<name>-recovery", version 1.
//
//   versions   key: seq (auto)   index byProject   one record per stored version
//   damaged    key: seq (auto)   index byProject   unreadable copies, kept for the user
//
// Every write is one transaction: the duplicate and stale checks, the add and the pruning. Two
// connections cannot interleave inside one, and a failed write rolls back.

import { type DBSchema, type IDBPDatabase, openDB } from 'idb';
import { PersistenceError, toPersistenceError } from './result';
import { decideAdd, duplicateOf, removedCopy, revisionAfterDuplicate, versionsToPrune, type AddResult, type DamagedRecord, type PruneResult, type PrunePolicy, type RecoveryStore, type StoredVersion, type VersionRecord } from './recovery-store';

interface RecoverySchema extends DBSchema {
  versions: { key: number; value: StoredVersion; indexes: { byProject: string } };
  damaged: { key: number; value: DamagedRecord & { seq?: number }; indexes: { byProject: string } };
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

  async addVersion(rec: VersionRecord, policy: PrunePolicy): Promise<AddResult> {
    const tx = this.db.transaction(['versions'], 'readwrite');
    const store = tx.objectStore('versions');
    const existing = await store.index('byProject').getAll(rec.projectId);
    const dup = duplicateOf(existing, rec);
    if (dup) {
      const bump = revisionAfterDuplicate(dup, rec);
      if (bump) {
        const row = await store.get(dup.seq);
        if (row) await store.put({ ...row, ...bump });
      }
      await tx.done;
      return { stored: false, reason: 'duplicate' };
    }
    const decision = decideAdd(existing, rec);
    if (decision !== 'add') {
      await tx.done;
      return { stored: false, reason: decision };
    }
    // No seq property: the store assigns it, so the key is auto-increment.
    const seq = await store.add({ ...rec } as StoredVersion);
    const after = await store.index('byProject').getAll(rec.projectId);
    const plan = versionsToPrune(after, policy, seq);
    for (const seq of plan.seqs) await store.delete(seq);
    await tx.done;
    return { stored: true, pruned: plan.seqs.length, removedOthers: plan.removedOthers.map(removedCopy), removedOthersReason: plan.removedOthersReason };
  }

  async prune(projectId: string, policy: PrunePolicy): Promise<PruneResult> {
    const tx = this.db.transaction(['versions'], 'readwrite');
    const store = tx.objectStore('versions');
    const plan = versionsToPrune(await store.index('byProject').getAll(projectId), policy);
    for (const seq of plan.seqs) await store.delete(seq);
    await tx.done;
    return { pruned: plan.seqs.length, removedOthers: plan.removedOthers.map(removedCopy), removedOthersReason: plan.removedOthersReason };
  }

  async deleteVersion(projectId: string, seq: number): Promise<boolean> {
    const tx = this.db.transaction(['versions'], 'readwrite');
    const row = await tx.objectStore('versions').get(seq);
    if (!row || row.projectId !== projectId) {
      await tx.done;
      return false;
    }
    await tx.objectStore('versions').delete(seq);
    await tx.done;
    return true;
  }

  async versions(projectId: string): Promise<StoredVersion[]> {
    const rows = await this.db.transaction(['versions'], 'readonly').objectStore('versions').index('byProject').getAll(projectId);
    return rows.sort((a, b) => a.seq - b.seq);
  }

  async versionProjectIds(): Promise<string[]> {
    const ids = new Set<string>();
    const index = this.db.transaction('versions').store.index('byProject');
    let cursor = await index.openKeyCursor();
    while (cursor) {
      ids.add(String(cursor.key));
      cursor = await cursor.continue();
    }
    return [...ids];
  }

  async deleteSessionVersions(projectId: string, sessionId: string): Promise<number> {
    const tx = this.db.transaction(['versions'], 'readwrite');
    const store = tx.objectStore('versions');
    const rows = await store.index('byProject').getAll(projectId);
    let removed = 0;
    for (const row of rows) {
      if (row.sessionId === sessionId && row.origin !== 'file') {
        await store.delete(row.seq);
        removed++;
      }
    }
    await tx.done;
    return removed;
  }

  async deleteVersions(projectId: string): Promise<void> {
    const tx = this.db.transaction(['versions'], 'readwrite');
    const versions = tx.objectStore('versions');
    for (const key of await versions.index('byProject').getAllKeys(projectId)) await versions.delete(key);
    await tx.done;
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

  async close(): Promise<void> {
    this.db.close();
  }
}
