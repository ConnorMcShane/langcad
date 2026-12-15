// Project file envelope, version 1 of the saved format.
//
// Only the document is saved: never the mesh, kernel tokens or caches. The regenerated result is
// rebuilt on open. The checksum is SHA-256 over the canonical JSON of the document, so it does not
// depend on property order and a hand edit is detected.

import { canonicalJson } from '../core/canonical';
import { sha256Hex } from '../core/sha256';
import { migrateDocument, SchemaError } from '../schema/migrate';
import type { ModelDocument } from '../schema/types';

export const PROJECT_FORMAT = 'sketch-studio.project' as const;
/** Version of this envelope. Independent of the document schema version. */
export const PROJECT_FORMAT_VERSION = 1;

export interface ProjectEnvelope {
  readonly format: typeof PROJECT_FORMAT;
  readonly formatVersion: number;
  readonly schemaVersion: number;
  readonly savedAt: string;
  readonly checksum: string;
  readonly document: ModelDocument;
}

export type ProjectFileErrorCode = 'PARSE' | 'FORMAT' | 'CHECKSUM';

export class ProjectFileError extends Error {
  readonly code: ProjectFileErrorCode;
  constructor(code: ProjectFileErrorCode, message: string) {
    super(message);
    this.name = 'ProjectFileError';
    this.code = code;
  }
}

export function documentChecksum(doc: ModelDocument): string {
  return sha256Hex(canonicalJson(doc));
}

export function serializeProject(doc: ModelDocument, savedAt: string): string {
  const envelope: ProjectEnvelope = {
    format: PROJECT_FORMAT,
    formatVersion: PROJECT_FORMAT_VERSION,
    schemaVersion: doc.schemaVersion,
    savedAt,
    checksum: documentChecksum(doc),
    document: doc,
  };
  return JSON.stringify(envelope, null, 2);
}

function migrateOrThrow(raw: unknown): ModelDocument {
  try {
    return migrateDocument(raw);
  } catch (err) {
    if (err instanceof SchemaError) throw new ProjectFileError('FORMAT', err.message);
    throw err;
  }
}

/**
 * Parses a project file. Accepts the envelope, or a bare document from before the envelope
 * existed. The document is always migrated to the current schema. A newer envelope version or a
 * newer schema is refused rather than downgraded, and a checksum mismatch is an error.
 */
export function parseProject(text: string): { document: ModelDocument; savedAt?: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new ProjectFileError('PARSE', `not JSON: ${(err as Error).message}`);
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new ProjectFileError('FORMAT', 'project file is not an object');
  const rec = raw as Record<string, unknown>;
  if (rec.format === PROJECT_FORMAT) {
    if (typeof rec.formatVersion !== 'number' || !Number.isInteger(rec.formatVersion) || rec.formatVersion < 1) {
      throw new ProjectFileError('FORMAT', `format version ${String(rec.formatVersion)} is not valid`);
    }
    if (rec.formatVersion > PROJECT_FORMAT_VERSION) {
      throw new ProjectFileError('FORMAT', `format version ${rec.formatVersion} is newer than this build (${PROJECT_FORMAT_VERSION})`);
    }
    if (typeof rec.checksum !== 'string' || typeof rec.savedAt !== 'string' || typeof rec.document !== 'object' || rec.document === null) {
      throw new ProjectFileError('FORMAT', 'project envelope is missing its checksum, timestamp or document');
    }
    if (documentChecksum(rec.document as ModelDocument) !== rec.checksum) {
      throw new ProjectFileError('CHECKSUM', 'checksum mismatch: the file is damaged or was edited by hand');
    }
    return { document: migrateOrThrow(rec.document), savedAt: rec.savedAt };
  }
  return { document: migrateOrThrow(raw) };
}
