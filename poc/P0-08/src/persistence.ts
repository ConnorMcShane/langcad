// Project file envelope and autosave store interface.
//
// Only the document is saved, never the mesh or kernel data. The regenerated result is
// rebuilt on open. The checksum uses FNV-1a here so the prototype has no crypto dependency.
// The app should switch to SHA-256 through crypto.subtle.

import { migrateDocument, type ModelDocument, SchemaError } from './schema.ts';
import { fnv1a } from './provenance.ts';

export const PROJECT_FORMAT = 'sketch-studio.project';
export const PROJECT_FORMAT_VERSION = 1;

export interface ProjectEnvelope {
  readonly format: typeof PROJECT_FORMAT;
  readonly formatVersion: number;
  readonly schemaVersion: number;
  readonly savedAt: string;
  readonly checksum: string;
  readonly document: ModelDocument;
}

export class ProjectFileError extends Error {
  readonly code: 'PARSE' | 'FORMAT' | 'CHECKSUM';
  constructor(code: ProjectFileError['code'], message: string) {
    super(message);
    this.name = 'ProjectFileError';
    this.code = code;
  }
}

/** Canonical JSON with sorted keys, so the checksum does not depend on property order. */
function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  const keys = Object.keys(v).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
}

export function serializeProject(doc: ModelDocument, savedAt: string): string {
  const envelope: ProjectEnvelope = {
    format: PROJECT_FORMAT,
    formatVersion: PROJECT_FORMAT_VERSION,
    schemaVersion: doc.schemaVersion,
    savedAt,
    checksum: fnv1a(canonical(doc)),
    document: doc,
  };
  return JSON.stringify(envelope, null, 2);
}

/**
 * Parses a project file. Accepts the envelope or a bare document (older prototypes). The
 * document is always migrated to the current schema. A checksum mismatch is an error, so
 * a damaged file is not opened silently.
 */
export function parseProject(text: string): { document: ModelDocument; savedAt?: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new ProjectFileError('PARSE', `not JSON: ${(err as Error).message}`);
  }
  if (typeof raw !== 'object' || raw === null) throw new ProjectFileError('FORMAT', 'project file is not an object');
  const rec = raw as Record<string, unknown>;
  if (rec.format === PROJECT_FORMAT) {
    if (typeof rec.formatVersion !== 'number' || rec.formatVersion > PROJECT_FORMAT_VERSION) {
      throw new ProjectFileError('FORMAT', `format version ${String(rec.formatVersion)} is not supported`);
    }
    const env = rec as unknown as ProjectEnvelope;
    if (fnv1a(canonical(env.document)) !== env.checksum) throw new ProjectFileError('CHECKSUM', 'checksum mismatch: the file is damaged or was edited by hand');
    return { document: migrateOrThrow(env.document), savedAt: env.savedAt };
  }
  return { document: migrateOrThrow(raw) };
}

function migrateOrThrow(raw: unknown): ModelDocument {
  try {
    return migrateDocument(raw);
  } catch (err) {
    if (err instanceof SchemaError) throw new ProjectFileError('FORMAT', err.message);
    throw err;
  }
}

// ---------- autosave ----------

export interface AutosaveRecord {
  readonly projectId: string;
  /** Increases with every committed transaction. Used to tell a recovery copy from the saved file. */
  readonly revision: number;
  readonly savedAt: string;
  readonly text: string;
}

/**
 * Store interface. The app implements it on IndexedDB with the `idb` wrapper (ISC licence):
 * one object store for projects, one for autosave records, one for version snapshots.
 * Writes are single transactions, so a crash leaves either the old or the new record.
 */
export interface ProjectStore {
  putAutosave(record: AutosaveRecord): Promise<void>;
  getAutosave(projectId: string): Promise<AutosaveRecord | undefined>;
  clearAutosave(projectId: string): Promise<void>;
  putSnapshot(projectId: string, label: string, text: string): Promise<void>;
  listSnapshots(projectId: string): Promise<readonly string[]>;
}

export class MemoryProjectStore implements ProjectStore {
  private readonly autosaves = new Map<string, AutosaveRecord>();
  private readonly snapshots = new Map<string, { label: string; text: string }[]>();

  async putAutosave(record: AutosaveRecord): Promise<void> {
    const prev = this.autosaves.get(record.projectId);
    // Never replace a newer recovery copy with an older one.
    if (prev && prev.revision > record.revision) return;
    this.autosaves.set(record.projectId, record);
  }

  async getAutosave(projectId: string): Promise<AutosaveRecord | undefined> {
    return this.autosaves.get(projectId);
  }

  async clearAutosave(projectId: string): Promise<void> {
    this.autosaves.delete(projectId);
  }

  async putSnapshot(projectId: string, label: string, text: string): Promise<void> {
    const list = this.snapshots.get(projectId) ?? [];
    list.push({ label, text });
    this.snapshots.set(projectId, list);
  }

  async listSnapshots(projectId: string): Promise<readonly string[]> {
    return (this.snapshots.get(projectId) ?? []).map((s) => s.label);
  }
}
