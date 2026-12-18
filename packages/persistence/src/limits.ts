// Limits. The project file extension comes from the central config value (@cad/config).
import { PROJECT_FILE_EXTENSION as CONFIG_EXTENSION } from '@cad/config';

/** Extension for exported project files, for example "name.sketch-studio-3d.json". */
export const PROJECT_FILE_EXTENSION: string = CONFIG_EXTENSION;

/** Largest envelope accepted for storing, autosaving, exporting or importing. */
export const MAX_PROJECT_BYTES = 10 * 1024 * 1024;

/** Most imported-file bytes one project file may carry, and the most one import may add (P7-04). */
export const MAX_IMPORT_BYTES = 50 * 1024 * 1024;

/**
 * Largest exported project file: the imported files in base64 (a third larger than the bytes) and the document.
 * A project without imports is never larger than MAX_PROJECT_BYTES.
 */
export const MAX_EXPORT_FILE_BYTES = Math.ceil((MAX_IMPORT_BYTES * 4) / 3) + MAX_PROJECT_BYTES;

/**
 * Autosaved versions kept per project. Older ones are pruned, oldest first. Separately, the newest file copy
 * (the saved content that the last save replaced) is kept as history.
 */
export const VERSIONS_PER_PROJECT = 5;

/** Longest project name, in characters after trimming. */
export const MAX_NAME_LENGTH = 120;

/** How long an open may wait before it is reported as BLOCKED. */
export const OPEN_TIMEOUT_MS = 5000;
