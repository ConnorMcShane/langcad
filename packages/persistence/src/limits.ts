// Limits and the project file extension. The extension is derived from the central config value,
// because @cad/config does not yet export a file extension (reported to the orchestrator).
import { STORAGE_PREFIX } from '@cad/config';

/** Extension for exported project files, for example "name.sketch-studio-3d.json". */
export const PROJECT_FILE_EXTENSION = `.${STORAGE_PREFIX}.json`;

/** Largest envelope accepted for storing, autosaving, exporting or importing. */
export const MAX_PROJECT_BYTES = 10 * 1024 * 1024;

/**
 * Autosaved versions kept per project. Older ones are pruned, oldest first. Separately, the newest file copy
 * (the saved content that the last save replaced) is kept as history.
 */
export const VERSIONS_PER_PROJECT = 5;

/** Longest project name, in characters after trimming. */
export const MAX_NAME_LENGTH = 120;

/** How long an open may wait before it is reported as BLOCKED. */
export const OPEN_TIMEOUT_MS = 5000;
