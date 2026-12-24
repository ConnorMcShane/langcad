// Project file envelope. Version 3 (ADR-019): the file holds the model's program text and nothing that repeats it. The feature
// history is compiled from the text when the file is opened. A file that travels with imported parts also carries their bytes in
// `blobs`, each with its SHA-256 and base64.
//
// Never saved: the mesh, kernel tokens, caches or the compiled history. The checksum is over the text, so damage is found.
// Versions 1 and 2 held the history as JSON. They still open, and are written as version 3 at the next save. One case still writes
// version 1 or 2: a model that cannot be written as text, so that nothing a person made is ever lost to a fault in the language.

import { canonicalJson } from '../core/canonical';
import { sha256Hex, sha256HexBytes } from '../core/sha256';
import { compileProgram } from '../lang/compile';
import { reconcile } from '../lang/reconcile';
import { positionOf } from '../lang/syntax';
import { migrateDocument, SchemaError } from '../schema/migrate';
import { SCHEMA_VERSION, type ModelDocument } from '../schema/types';

export const PROJECT_FORMAT = 'sketch-studio.project' as const;
/** The newest version of this envelope this build reads, and the one it writes. Independent of the document schema version. */
export const PROJECT_FORMAT_VERSION = 3;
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
  /** The model's identity: the program does not state it. */
  readonly documentId: string;
  /** The model, as a program in the CAD language. */
  readonly source: string;
  /** Exported files only: the imported files the model refers to, by hash. */
  readonly blobs?: readonly { readonly sha256: string; readonly bytes: string }[];
}

/**
 * The SHA-256 of every file the document imports, each once, in document order: a body import (an Import feature) or a
 * DXF or SVG import (a sketch's importedFrom, P8-05), or a part of the user's own (ADR-034). All keep their bytes in the blob store, so all are carried.
 */
export function importSourceHashes(doc: ModelDocument): string[] {
  const out: string[] = [];
  for (const f of doc.features) {
    const hash = f.kind === 'import' ? f.source.sha256 : f.kind === 'sketch' ? f.importedFrom?.sha256 : f.kind === 'standardPart' ? f.file?.sha256 : undefined;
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

/** The text of a model: the given one when it is known, otherwise written now. Null when it cannot be written. */
function textOf(doc: ModelDocument, known: string | null | undefined): string | null {
  try {
    return reconcile(known ?? null, doc);
  } catch {
    return null;
  }
}

function envelopeOf(doc: ModelDocument, savedAt: string, known: string | null | undefined, blobs?: ProjectEnvelope['blobs']): string {
  const source = textOf(doc, known);
  if (source === null) {
    return JSON.stringify({ format: PROJECT_FORMAT, formatVersion: blobs ? 2 : 1, schemaVersion: doc.schemaVersion, savedAt, checksum: documentChecksum(doc), document: doc, ...(blobs ? { blobs } : {}) }, null, 2);
  }
  const envelope: ProjectEnvelope = { format: PROJECT_FORMAT, formatVersion: PROJECT_FORMAT_VERSION, schemaVersion: doc.schemaVersion, savedAt, checksum: sha256Hex(source), documentId: doc.id, source, ...(blobs ? { blobs } : {}) };
  return JSON.stringify(envelope, null, 2);
}

/** Writes a project. `source` is the program the model already has: its comments and form are kept. */
export function serializeProject(doc: ModelDocument, savedAt: string, source?: string | null): string {
  return envelopeOf(doc, savedAt, source);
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
 * Writes an exported project file. A document with no imports is written exactly as serializeProject writes it. With imports,
 * each imported file its document refers to must be in `blobs`, checked by hash when the file is read.
 */
export function serializeProjectFile(doc: ModelDocument, savedAt: string, blobs: readonly ExportBlob[], source?: string | null): string {
  const sources = importSourceHashes(doc);
  if (sources.length === 0) return serializeProject(doc, savedAt, source);
  const total = blobs.reduce((sum, b) => sum + b.bytes.byteLength, 0);
  if (total > MAX_EXPORT_BLOB_BYTES) throw new ProjectFileError('FORMAT', `the imported files total ${total} bytes, over the ${MAX_EXPORT_BLOB_BYTES} byte limit`);
  for (const h of sources) {
    if (!blobs.some((b) => b.sha256 === h)) throw new ProjectFileError('FORMAT', `the imported file ${h} is not among the blobs`);
  }
  return envelopeOf(doc, savedAt, source, blobs.map((b) => ({ sha256: b.sha256, bytes: toBase64(b.bytes) })));
}

function readBlobs(raw: unknown, doc: ModelDocument): ExportBlob[] {
  if (!Array.isArray(raw)) throw new ProjectFileError('FORMAT', 'the project has no blobs section');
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

export interface ParsedProject {
  readonly document: ModelDocument;
  /** The program the document was compiled from. Absent for a file from before ADR-019. */
  readonly source?: string;
  readonly savedAt?: string;
  readonly blobs: ExportBlob[];
}

/** Compiles a program that must be right as it stands: a saved file or a .cad file. */
export function documentOfProgram(source: string, id?: string): ModelDocument {
  const c = compileProgram(source, id !== undefined ? { id } : {});
  const first = c.diagnostics.find((d) => d.severity === 'error');
  if (first) throw new ProjectFileError('FORMAT', `the program has an error on line ${positionOf(source, first.span.start).line}: ${first.message}`);
  return c.document;
}

/**
 * Parses a project file. Accepts the envelope, or a bare document from before the envelope existed. An older document is migrated
 * to the current schema. A newer envelope version or a newer schema is refused rather than downgraded, and a checksum mismatch is
 * an error.
 */
export function parseProject(text: string): ParsedProject {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new ProjectFileError('PARSE', `not JSON: ${(err as Error).message}`);
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new ProjectFileError('FORMAT', 'project file is not an object');
  const rec = raw as Record<string, unknown>;
  if (rec.format !== PROJECT_FORMAT) return { document: migrateOrThrow(raw), blobs: [] };
  const version = rec.formatVersion;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) throw new ProjectFileError('FORMAT', `format version ${String(version)} is not valid`);
  if (version > PROJECT_FORMAT_VERSION) throw new ProjectFileError('FORMAT', `format version ${version} is newer than this build (${PROJECT_FORMAT_VERSION})`);
  if (typeof rec.checksum !== 'string' || typeof rec.savedAt !== 'string') throw new ProjectFileError('FORMAT', 'project envelope is missing its checksum or timestamp');
  if (version === PROJECT_FORMAT_VERSION) {
    if (typeof rec.source !== 'string' || typeof rec.documentId !== 'string') throw new ProjectFileError('FORMAT', 'project envelope is missing its program');
    if (typeof rec.schemaVersion === 'number' && rec.schemaVersion > SCHEMA_VERSION) throw new ProjectFileError('FORMAT', `the model uses schema version ${rec.schemaVersion}, which is newer than this build (${SCHEMA_VERSION})`);
    if (sha256Hex(rec.source) !== rec.checksum) throw new ProjectFileError('CHECKSUM', 'checksum mismatch: the file is damaged or was edited by hand');
    const document = documentOfProgram(rec.source, rec.documentId);
    return { document, source: rec.source, savedAt: rec.savedAt, blobs: rec.blobs === undefined ? [] : readBlobs(rec.blobs, document) };
  }
  if (typeof rec.document !== 'object' || rec.document === null) throw new ProjectFileError('FORMAT', 'project envelope is missing its document');
  if (documentChecksum(rec.document as ModelDocument) !== rec.checksum) throw new ProjectFileError('CHECKSUM', 'checksum mismatch: the file is damaged or was edited by hand');
  const document = migrateOrThrow(rec.document);
  return { document, savedAt: rec.savedAt, blobs: version === 2 ? readBlobs(rec.blobs, document) : [] };
}
