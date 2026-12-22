// Project file envelope. Version 1 is the saved format, and the stored record of every project. Version 2 is an
// exported file that also carries the bytes of the imported files (P7-04): a `blobs` section, each entry the file's
// SHA-256 and its bytes in base64. A project with no imports is written as version 1, exactly as before.
//
// Only the document is saved: never the mesh, kernel tokens or caches. The regenerated result is
// rebuilt on open. The checksum is SHA-256 over the canonical JSON of the document, so it does not
// depend on property order and a hand edit is detected.

import { canonicalJson } from '../core/canonical';
import { sha256Hex, sha256HexBytes } from '../core/sha256';
import { migrateDocument, SchemaError } from '../schema/migrate';
import type { ModelDocument } from '../schema/types';

export const PROJECT_FORMAT = 'sketch-studio.project' as const;
/** The newest version of this envelope this build reads. Independent of the document schema version. */
export const PROJECT_FORMAT_VERSION = 2;
/** The version written for a project with no imports, and for every stored record. */
export const PROJECT_FORMAT_VERSION_PLAIN = 1;
/** The most imported-file bytes one exported file may carry (P7-04). */
export const MAX_EXPORT_BLOB_BYTES = 50 * 1024 * 1024;

/** One imported file in an exported file. `bytes` is base64 in the file and a Uint8Array once parsed. */
export interface ExportBlob {
  readonly sha256: string;
  readonly bytes: Uint8Array;
}

export interface ProjectEnvelope {
  readonly format: typeof PROJECT_FORMAT;
  readonly formatVersion: number;
  readonly schemaVersion: number;
  readonly savedAt: string;
  readonly checksum: string;
  readonly document: ModelDocument;
  /** Version 2 only: the imported files the document refers to, by hash. */
  readonly blobs?: readonly { readonly sha256: string; readonly bytes: string }[];
  /**
   * The model as canonical geometry IR text, when the app could serialize it (ADR-016, first slice). Optional and additive:
   * older builds read the document and ignore it. The document layer keeps it as text and does not read it.
   */
  readonly geometryIr?: string;
  /**
   * The model's earlier IR texts, newest first: each save that changed the model keeps the text it replaced, up to
   * IR_HISTORY_LIMIT. Optional and additive, like geometryIr.
   */
  readonly irHistory?: readonly string[];
}

/** Earlier IR revisions kept in a project file. */
export const IR_HISTORY_LIMIT = 20;

/** Returns the project text with its IR history set (newest first, capped). An empty history removes the key. */
export function withIrHistory(text: string, history: readonly string[]): string {
  const raw = JSON.parse(text) as Record<string, unknown>;
  const { irHistory: _old, ...rest } = raw;
  const kept = history.slice(0, IR_HISTORY_LIMIT);
  const next = kept.length > 0 ? { ...rest, irHistory: kept } : rest;
  return JSON.stringify(next, null, 2);
}

/**
 * The SHA-256 of every file the document imports, each once, in document order: a body import (an Import feature) or a
 * DXF or SVG import (a sketch's importedFrom, P8-05). Both keep their bytes in the blob store, so both are carried.
 */
export function importSourceHashes(doc: ModelDocument): string[] {
  const out: string[] = [];
  for (const f of doc.features) {
    const hash = f.kind === 'import' ? f.source.sha256 : f.kind === 'sketch' ? f.importedFrom?.sha256 : undefined;
    if (hash !== undefined && !out.includes(hash)) out.push(hash);
  }
  return out;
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

export function serializeProject(doc: ModelDocument, savedAt: string, geometryIr?: string): string {
  const envelope: ProjectEnvelope = {
    format: PROJECT_FORMAT,
    formatVersion: PROJECT_FORMAT_VERSION_PLAIN,
    schemaVersion: doc.schemaVersion,
    savedAt,
    checksum: documentChecksum(doc),
    document: doc,
    ...(geometryIr !== undefined ? { geometryIr } : {}),
  };
  return JSON.stringify(envelope, null, 2);
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}

const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function fromBase64(text: string): Uint8Array {
  if (!BASE64.test(text)) throw new ProjectFileError('FORMAT', 'an imported file in the project is not valid base64');
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/**
 * Writes an exported project file. A document with no imports is written exactly as serializeProject writes it.
 * A document with imports is version 2: each imported file its document refers to must be in `blobs`, checked by
 * hash when the file is read.
 */
export function serializeProjectFile(doc: ModelDocument, savedAt: string, blobs: readonly ExportBlob[]): string {
  const sources = importSourceHashes(doc);
  if (sources.length === 0) return serializeProject(doc, savedAt);
  const total = blobs.reduce((sum, b) => sum + b.bytes.byteLength, 0);
  if (total > MAX_EXPORT_BLOB_BYTES) throw new ProjectFileError('FORMAT', `the imported files total ${total} bytes, over the ${MAX_EXPORT_BLOB_BYTES} byte limit`);
  for (const h of sources) {
    if (!blobs.some((b) => b.sha256 === h)) throw new ProjectFileError('FORMAT', `the imported file ${h} is not among the blobs`);
  }
  const envelope: ProjectEnvelope = {
    format: PROJECT_FORMAT,
    formatVersion: PROJECT_FORMAT_VERSION,
    schemaVersion: doc.schemaVersion,
    savedAt,
    checksum: documentChecksum(doc),
    document: doc,
    blobs: blobs.map((b) => ({ sha256: b.sha256, bytes: toBase64(b.bytes) })),
  };
  return JSON.stringify(envelope, null, 2);
}

function readBlobs(raw: unknown, doc: ModelDocument): ExportBlob[] {
  if (!Array.isArray(raw)) throw new ProjectFileError('FORMAT', 'project version 2 has no blobs section');
  const out: ExportBlob[] = [];
  let total = 0;
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null || typeof (entry as { sha256?: unknown }).sha256 !== 'string' || typeof (entry as { bytes?: unknown }).bytes !== 'string') {
      throw new ProjectFileError('FORMAT', 'a blob in the project is not an object with sha256 and bytes');
    }
    const e = entry as { sha256: string; bytes: string };
    // Refuse before decoding: a base64 string of n characters is about 3n/4 bytes.
    total += Math.floor((e.bytes.length * 3) / 4);
    if (total > MAX_EXPORT_BLOB_BYTES + 3) throw new ProjectFileError('FORMAT', `the imported files total over the ${MAX_EXPORT_BLOB_BYTES} byte limit`);
    const bytes = fromBase64(e.bytes);
    if (sha256HexBytes(bytes) !== e.sha256) throw new ProjectFileError('CHECKSUM', `an imported file does not match its hash ${e.sha256}: the file is damaged`);
    out.push({ sha256: e.sha256, bytes });
  }
  for (const h of importSourceHashes(doc)) {
    if (!out.some((b) => b.sha256 === h)) throw new ProjectFileError('FORMAT', `the project imports a file (${h}) that is not in its blobs section`);
  }
  return out;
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
export function parseProject(text: string): { document: ModelDocument; savedAt?: string; blobs: ExportBlob[]; geometryIr?: string; irHistory?: string[] } {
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
    const document = migrateOrThrow(rec.document);
    const geometryIr = typeof rec.geometryIr === 'string' ? rec.geometryIr : undefined;
    const irHistory = Array.isArray(rec.irHistory) && rec.irHistory.every((t) => typeof t === 'string') ? (rec.irHistory as string[]) : undefined;
    const extra = { ...(geometryIr !== undefined ? { geometryIr } : {}), ...(irHistory !== undefined ? { irHistory } : {}) };
    if (rec.formatVersion === PROJECT_FORMAT_VERSION) {
      return { document, savedAt: rec.savedAt, blobs: readBlobs(rec.blobs, document), ...extra };
    }
    return { document, savedAt: rec.savedAt, blobs: [], ...extra };
  }
  return { document: migrateOrThrow(raw), blobs: [] };
}
