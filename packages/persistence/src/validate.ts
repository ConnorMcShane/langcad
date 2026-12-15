// Validation of stored or imported project text, through the document package only. Every project
// text passes here before it is saved, exported, autosaved or shown, so a bad write is refused
// and a bad read is reported instead of loaded.
import { documentChecksum, parseProject, ProjectFileError, PROJECT_FORMAT_VERSION, SCHEMA_VERSION, SchemaError, type ModelDocument } from '@cad/document';
import { MAX_PROJECT_BYTES } from './limits';
import { utf8ByteLength } from './bytes';
import { failure, ok, type Outcome, type StorageErrorCode } from './result';

export interface ValidProject {
  readonly document: ModelDocument;
  /** Checksum of the canonical document. Equal checksums mean equal models, whatever the file text. */
  readonly checksum: string;
  /** The savedAt timestamp recorded in the envelope, or undefined for a bare document. */
  readonly savedAt: string | undefined;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Checks a project text. Refuses sizes over `maxBytes`, text that is not JSON, envelopes and
 * documents from a newer format or schema, and anything the document package rejects.
 */
export function readProjectText(text: string, maxBytes: number = MAX_PROJECT_BYTES): Outcome<ValidProject> {
  const size = utf8ByteLength(text);
  if (size > maxBytes) return failure('TOO_LARGE', `the project is ${size} bytes, over the ${maxBytes} byte limit`);

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return failure('MALFORMED', `the file is not JSON: ${(err as Error).message}`);
  }
  if (isRecord(raw)) {
    if (typeof raw.formatVersion === 'number' && raw.formatVersion > PROJECT_FORMAT_VERSION) {
      return failure('NEWER_FORMAT', `the file uses format version ${raw.formatVersion}; this build reads up to ${PROJECT_FORMAT_VERSION}`);
    }
    // Both the envelope and the document carry a schema version. Either one being newer is refused.
    const declared = [raw.schemaVersion, isRecord(raw.document) ? raw.document.schemaVersion : undefined];
    for (const schema of declared) {
      if (typeof schema === 'number' && schema > SCHEMA_VERSION) {
        return failure('NEWER_FORMAT', `the model uses schema version ${schema}; this build reads up to ${SCHEMA_VERSION}`);
      }
    }
  }

  try {
    const parsed = parseProject(text);
    return ok({ document: parsed.document, checksum: documentChecksum(parsed.document), savedAt: parsed.savedAt });
  } catch (err) {
    if (err instanceof ProjectFileError) {
      if (err.code === 'CHECKSUM') return failure('CHECKSUM_MISMATCH', err.message);
      return failure('MALFORMED', err.message);
    }
    if (err instanceof SchemaError) {
      const code: StorageErrorCode = err.code === 'FUTURE_SCHEMA' ? 'NEWER_FORMAT' : 'MALFORMED';
      return failure(code, err.message);
    }
    return failure('MALFORMED', err instanceof Error ? err.message : String(err));
  }
}
