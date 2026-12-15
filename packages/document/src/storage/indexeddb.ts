// IndexedDB implementation of ProjectStore, using the `idb` wrapper (ISC licence). Separate entry
// point: import from "@cad/document/indexeddb", so the headless core never loads IndexedDB.
//
// Stores:
//   projects   key: id                      one saved envelope per project
//   autosave   key: projectId               one recovery copy per project
//   snapshots  key: seq (auto-increment)    version snapshots, indexed by projectId
//
// Every method is one transaction. Autosave reads and writes inside one readwrite transaction, so
// the monotonic rule holds even when two tabs write at the same time.

import { type DBSchema, type IDBPDatabase, openDB } from 'idb';
import type { AutosaveRecord, ProjectRecord, ProjectStore, ProjectSummary, SnapshotRecord, SnapshotSummary } from '../persistence/project-store';

export const DEFAULT_DB_NAME = 'sketch-studio';
const DB_VERSION = 1;

interface CadDb extends DBSchema {
  projects: { key: string; value: ProjectRecord };
  autosave: { key: string; value: AutosaveRecord };
  snapshots: { key: number; value: SnapshotRecord; indexes: { byProject: string } };
}

export class IndexedDbProjectStore implements ProjectStore {
  private readonly dbPromise: Promise<IDBPDatabase<CadDb>>;

  constructor(name: string = DEFAULT_DB_NAME) {
    this.dbPromise = openDB<CadDb>(name, DB_VERSION, {
      upgrade(db) {
        db.createObjectStore('projects', { keyPath: 'id' });
        db.createObjectStore('autosave', { keyPath: 'projectId' });
        const snaps = db.createObjectStore('snapshots', { keyPath: 'seq', autoIncrement: true });
        snaps.createIndex('byProject', 'projectId');
      },
    });
  }

  async close(): Promise<void> {
    (await this.dbPromise).close();
  }

  async saveProject(record: ProjectRecord): Promise<void> {
    const db = await this.dbPromise;
    await db.put('projects', { ...record });
  }

  async loadProject(id: string): Promise<ProjectRecord | undefined> {
    const db = await this.dbPromise;
    return db.get('projects', id);
  }

  async listProjects(): Promise<ProjectSummary[]> {
    const db = await this.dbPromise;
    const all = await db.getAll('projects');
    return all.map(({ id, name, updatedAt }) => ({ id, name, updatedAt })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  async duplicateProject(fromId: string, toId: string, name: string, updatedAt: string): Promise<boolean> {
    const db = await this.dbPromise;
    const tx = db.transaction('projects', 'readwrite');
    const src = await tx.store.get(fromId);
    const taken = await tx.store.get(toId);
    if (!src || taken) {
      await tx.done;
      return false;
    }
    await tx.store.put({ id: toId, name, updatedAt, text: src.text });
    await tx.done;
    return true;
  }

  async deleteProject(id: string): Promise<void> {
    const db = await this.dbPromise;
    const tx = db.transaction(['projects', 'autosave', 'snapshots'], 'readwrite');
    await tx.objectStore('projects').delete(id);
    await tx.objectStore('autosave').delete(id);
    const snaps = tx.objectStore('snapshots');
    for (const key of await snaps.index('byProject').getAllKeys(id)) await snaps.delete(key);
    await tx.done;
  }

  async putAutosave(record: AutosaveRecord): Promise<boolean> {
    const db = await this.dbPromise;
    const tx = db.transaction('autosave', 'readwrite');
    const prev = await tx.store.get(record.projectId);
    if (prev && prev.revision > record.revision) {
      await tx.done;
      return false;
    }
    await tx.store.put({ ...record });
    await tx.done;
    return true;
  }

  async getAutosave(projectId: string): Promise<AutosaveRecord | undefined> {
    const db = await this.dbPromise;
    return db.get('autosave', projectId);
  }

  async clearAutosave(projectId: string): Promise<void> {
    const db = await this.dbPromise;
    await db.delete('autosave', projectId);
  }

  async addSnapshot(projectId: string, label: string, savedAt: string, text: string): Promise<SnapshotSummary> {
    const db = await this.dbPromise;
    // The key is assigned by the store (auto-increment) and written into the record.
    const seq = await db.add('snapshots', { projectId, label, savedAt, text } as SnapshotRecord);
    return { projectId, seq, label, savedAt };
  }

  async listSnapshots(projectId: string): Promise<SnapshotSummary[]> {
    const db = await this.dbPromise;
    const all = await db.getAllFromIndex('snapshots', 'byProject', projectId);
    return all.map(({ seq, label, savedAt }) => ({ projectId, seq, label, savedAt })).sort((a, b) => a.seq - b.seq);
  }

  async getSnapshot(projectId: string, seq: number): Promise<SnapshotRecord | undefined> {
    const db = await this.dbPromise;
    const rec = await db.get('snapshots', seq);
    return rec && rec.projectId === projectId ? rec : undefined;
  }
}
