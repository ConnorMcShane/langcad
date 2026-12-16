/**
 * Central product configuration.
 *
 * The product name is a neutral internal codename until the user confirms a
 * final name (spec section 2). Change it here only; nothing else in the code
 * base may hard-code it.
 */
export const PRODUCT_NAME = 'Sketch Studio 3D';

/** Prefix for localStorage keys, so a renamed product does not inherit old state. */
export const STORAGE_PREFIX = 'sketch-studio-3d';

/** Key under which the persisted workspace (theme, layout, view mode) is stored. */
export const WORKSPACE_STORAGE_KEY = `${STORAGE_PREFIX}.workspace.v1`;

/** Default model length unit shown in the UI. */
export const MODEL_UNIT = 'mm';

/** File extension of exported and imported project files, for example "bracket.sketch-studio-3d.json". */
export const PROJECT_FILE_EXTENSION = `.${STORAGE_PREFIX}.json`;

/** Name of the IndexedDB database that holds projects, autosaved copies and damaged copies. */
export const PROJECT_DATABASE_NAME = STORAGE_PREFIX;

/** localStorage key holding the id of the project that was open, so a reload returns to it. */
export const CURRENT_PROJECT_STORAGE_KEY = `${STORAGE_PREFIX}.current-project.v1`;
