// IndexedDB implementation of ProjectStore, using the `idb` wrapper (ISC licence). Separate entry
// point: import from "@cad/document/indexeddb", so the headless core never loads IndexedDB.
//
// Stores:
//   projects   key: id                      one saved envelope per project
//   autosave   key: projectId               one recovery copy per project
//   snapshots  key: seq (auto-increment)    version snapshots, indexed by projectId
//   blobs      key: sha256                  imported files, each written once (P7-04)
//
// Every method is one transaction. Autosave reads and writes inside one readwrite transaction, so
// the monotonic rule holds even when two tabs write at the same time.
//
// Version 1 had the first three stores. Version 2 adds `blobs`. The upgrade creates only the stores that are
// missing, so a database made by version 1 keeps every record it had.

import { type DBSchema, type IDBPDatabase, openDB } from 'idb';
import type { AutosaveRecord, BlobSummary, ProjectRecord, ProjectStore, ProjectSummary, SnapshotRecord, SnapshotSummary } from '../persistence/project-store';

export const DEFAULT_DB_NAME = 'sketch-studio';
export const DB_VERSION = 2;

export interface CadDb extends DBSchema {
  projects: { key: string; value: ProjectRecord };
  autosave: { key: string; value: AutosaveRecord };
  snapshots: { key: number; value: SnapshotRecord; indexes: { byProject: string } };
  blobs: { key: string; value: { sha256: string; bytes: Uint8Array } };
}

/** Opens (or upgrades) the app database. Creates each store that does not exist yet, and nothing else. */
export function openCadDatabase(name: string = DEFAULT_DB_NAME): Promise<IDBPDatabase<CadDb>> {
  return openDB<CadDb>(name, DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('autosave')) db.createObjectStore('autosave', { keyPath: 'projectId' });
      if (!db.objectStoreNames.contains('snapshots')) {
        const snaps = db.createObjectStore('snapshots', { keyPath: 'seq', autoIncrement: true });
        snaps.createIndex('byProject', 'projectId');
      }
      if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs', { keyPath: 'sha256' });
    },
  });
}

export class IndexedDbProjectStore implements ProjectStore {
  private readonly dbPromise: Promise<IDBPDatabase<CadDb>>;

  constructor(name: string = DEFAULT_DB_NAME) {
    this.dbPromise = openCadDatabase(name);
  }

  async putBlob(sha256: string, bytes: Uint8Array): Promise<boolean> {
    const db = await this.dbPromise;
    const tx = db.transaction('blobs', 'readwrite');
    if (await tx.store.get(sha256)) {
      await tx.done;
      return false;
    }
    await tx.store.put({ sha256, bytes: new Uint8Array(bytes) });
    await tx.done;
    return true;
  }

  async getBlob(sha256: string): Promise<Uint8Array | undefined> {
    const db = await this.dbPromise;
    const rec = await db.get('blobs', sha256);
    return rec ? new Uint8Array(rec.bytes) : undefined;
  }

  async listBlobs(): Promise<BlobSummary[]> {
    const db = await this.dbPromise;
    const tx = db.transaction('blobs', 'readonly');
    const out: BlobSummary[] = [];
    let cursor = await tx.store.openCursor();
    while (cursor) {
      out.push({ sha256: cursor.value.sha256, bytes: cursor.value.bytes.byteLength });
      cursor = await cursor.continue();
    }
    await tx.done;
    return out;
  }

  async deleteBlob(sha256: string): Promise<void> {
    const db = await this.dbPromise;
    await db.delete('blobs', sha256);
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
