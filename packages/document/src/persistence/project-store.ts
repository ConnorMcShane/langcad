// Project storage interface: saved projects, autosave (one recovery copy per project) and version
// snapshots. The IndexedDB adapter (entry point "./indexeddb") and the in-memory store both
// implement it, and the contract tests run against both.
//
// Rules every implementation keeps:
//   - Each write is one atomic step, so a crash leaves the old record or the new one.
//   - Autosave never replaces a newer revision with an older one. The refusal is reported.
//   - Deleting a project also deletes its autosave and snapshots.

export interface ProjectSummary {
  readonly id: string;
  readonly name: string;
  readonly updatedAt: string;
}

export interface ProjectRecord extends ProjectSummary {
  /** The serialized envelope, from serializeProject. */
  readonly text: string;
  /**
   * Optional. Revision of the last explicit save, and the checksum of the saved document. Stored in
   * the same record as the text, so one atomic write covers both, and a crash cannot leave them apart.
   * Records written before these fields existed have neither.
   */
  readonly savedRevision?: number;
  readonly savedChecksum?: string;
  /** Optional. The writer session that made the last explicit save. Revisions are only compared within one session. */
  readonly savedSessionId?: string;
}

export interface AutosaveRecord {
  readonly projectId: string;
  /** Increases with every committed change. Tells a recovery copy from the saved file. */
  readonly revision: number;
  readonly savedAt: string;
  readonly text: string;
}

export interface SnapshotSummary {
  readonly projectId: string;
  readonly seq: number;
  readonly label: string;
  readonly savedAt: string;
}

export interface SnapshotRecord extends SnapshotSummary {
  readonly text: string;
}

/** One imported file's bytes, kept once under its SHA-256. The document refers to it by hash only (P7-04). */
export interface BlobSummary {
  readonly sha256: string;
  readonly bytes: number;
}

export interface BlobStore {
  /** Writes the bytes once: a hash that is already stored is left as it is. Returns false when it was already stored. */
  putBlob(sha256: string, bytes: Uint8Array): Promise<boolean>;
  getBlob(sha256: string): Promise<Uint8Array | undefined>;
  listBlobs(): Promise<BlobSummary[]>;
  /** Removes a blob. The caller must already have checked that nothing refers to it. */
  deleteBlob(sha256: string): Promise<void>;
}

export interface ProjectStore extends BlobStore {
  saveProject(record: ProjectRecord): Promise<void>;
  loadProject(id: string): Promise<ProjectRecord | undefined>;
  listProjects(): Promise<ProjectSummary[]>;
  /** Copies a project under a new id and name. Returns false when the id is taken. */
  duplicateProject(fromId: string, toId: string, name: string, updatedAt: string): Promise<boolean>;
  deleteProject(id: string): Promise<void>;

  /** Returns false when the write was refused because a newer revision is stored. */
  putAutosave(record: AutosaveRecord): Promise<boolean>;
  getAutosave(projectId: string): Promise<AutosaveRecord | undefined>;
  clearAutosave(projectId: string): Promise<void>;

  addSnapshot(projectId: string, label: string, savedAt: string, text: string): Promise<SnapshotSummary>;
  listSnapshots(projectId: string): Promise<SnapshotSummary[]>;
  getSnapshot(projectId: string, seq: number): Promise<SnapshotRecord | undefined>;
}

/** An in-memory ProjectStore with the same rules as the IndexedDB adapter. */
export class MemoryProjectStore implements ProjectStore {
  private readonly blobs = new Map<string, Uint8Array>();
  private readonly projects = new Map<string, ProjectRecord>();

  async putBlob(sha256: string, bytes: Uint8Array): Promise<boolean> {
    if (this.blobs.has(sha256)) return false;
    this.blobs.set(sha256, new Uint8Array(bytes));
    return true;
  }

  async getBlob(sha256: string): Promise<Uint8Array | undefined> {
    const b = this.blobs.get(sha256);
    return b ? new Uint8Array(b) : undefined;
  }

  async listBlobs(): Promise<BlobSummary[]> {
    return [...this.blobs].map(([sha256, b]) => ({ sha256, bytes: b.byteLength })).sort((a, b) => (a.sha256 < b.sha256 ? -1 : a.sha256 > b.sha256 ? 1 : 0));
  }

  async deleteBlob(sha256: string): Promise<void> {
    this.blobs.delete(sha256);
  }
  private readonly autosaves = new Map<string, AutosaveRecord>();
  private readonly snapshots = new Map<string, SnapshotRecord[]>();
  private nextSeq = 1;

  async saveProject(record: ProjectRecord): Promise<void> {
    this.projects.set(record.id, { ...record });
  }

  async loadProject(id: string): Promise<ProjectRecord | undefined> {
    const p = this.projects.get(id);
    return p ? { ...p } : undefined;
  }

  async listProjects(): Promise<ProjectSummary[]> {
    return [...this.projects.values()]
      .map(({ id, name, updatedAt }) => ({ id, name, updatedAt }))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  async duplicateProject(fromId: string, toId: string, name: string, updatedAt: string): Promise<boolean> {
    const src = this.projects.get(fromId);
    if (!src || this.projects.has(toId)) return false;
    this.projects.set(toId, { id: toId, name, updatedAt, text: src.text });
    return true;
  }

  async deleteProject(id: string): Promise<void> {
    this.projects.delete(id);
    this.autosaves.delete(id);
    this.snapshots.delete(id);
  }

  async putAutosave(record: AutosaveRecord): Promise<boolean> {
    const prev = this.autosaves.get(record.projectId);
    if (prev && prev.revision > record.revision) return false;
    this.autosaves.set(record.projectId, { ...record });
    return true;
  }

  async getAutosave(projectId: string): Promise<AutosaveRecord | undefined> {
    const a = this.autosaves.get(projectId);
    return a ? { ...a } : undefined;
  }

  async clearAutosave(projectId: string): Promise<void> {
    this.autosaves.delete(projectId);
  }

  async addSnapshot(projectId: string, label: string, savedAt: string, text: string): Promise<SnapshotSummary> {
    const list = this.snapshots.get(projectId) ?? [];
    const rec: SnapshotRecord = { projectId, seq: this.nextSeq++, label, savedAt, text };
    list.push(rec);
    this.snapshots.set(projectId, list);
    return { projectId, seq: rec.seq, label, savedAt };
  }

  async listSnapshots(projectId: string): Promise<SnapshotSummary[]> {
    return (this.snapshots.get(projectId) ?? []).map(({ projectId: p, seq, label, savedAt }) => ({ projectId: p, seq, label, savedAt }));
  }

  async getSnapshot(projectId: string, seq: number): Promise<SnapshotRecord | undefined> {
    const s = (this.snapshots.get(projectId) ?? []).find((x) => x.seq === seq);
    return s ? { ...s } : undefined;
  }
}
