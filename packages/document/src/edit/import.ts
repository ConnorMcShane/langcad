// Import edits (P7-04). The file's bytes are not in the document: the source names them by SHA-256, and the bytes are
// kept in the project's file store. These functions only change the document; the store is the caller's.

import { EditError } from '../core/diagnostics';
import type { ImportFeature, ModelDocument } from '../schema/types';
import { addFeature, editFeature } from './commands';

export type ImportSource = ImportFeature['source'];

/** An Import feature for a file already in the file store. */
export function newImportFeature(id: string, source: ImportSource, suppressed = false): ImportFeature {
  return { id, kind: 'import', name: source.fileName, suppressed, source: { ...source, storage: 'blob' } };
}

/** Adds an Import feature at `index` (the end when absent). The kind's rules are checked as for any feature. */
export function addImportFeature(doc: ModelDocument, feature: ImportFeature, index?: number): ModelDocument {
  return addFeature(doc, feature, index);
}

/**
 * Points an Import feature at another file. The feature keeps its id and place in the tree, so the features after it are
 * rebuilt from the new file. The old file stays in the store until nothing refers to it.
 */
export function replaceImportFile(doc: ModelDocument, featureId: string, source: ImportSource): ModelDocument {
  return editFeature(doc, featureId, (f) => {
    if (f.kind !== 'import') throw new EditError('NOT_IMPORT', `feature ${featureId} is not an import`);
    return { ...f, name: source.fileName, source: { ...source, storage: 'blob' } };
  });
}
