/**
 * Central product configuration.
 *
 * The app is LangCAD Studio, and its CAD language is LangCAD (ADR-048). Change
 * the name here only; nothing else in the code base may hard-code it.
 */
export const PRODUCT_NAME = 'LangCAD Studio';

/**
 * Prefix of the browser's storage names. It is the app's first name, and stays so: another prefix would hide every saved
 * project, setting and own part of the people who use the app (ADR-048). Nobody sees it.
 */
export const STORAGE_PREFIX = 'sketch-studio-3d';

/** Key under which the persisted workspace (theme, layout, view mode) is stored. */
export const WORKSPACE_STORAGE_KEY = `${STORAGE_PREFIX}.workspace.v1`;

/** Default model length unit shown in the UI. */
export const MODEL_UNIT = 'mm';

/** File extension of exported and imported project files, for example "bracket.langcad.json". Files with the first name open too: any .json file can be chosen. */
export const PROJECT_FILE_EXTENSION = '.langcad.json';

/** Name of the IndexedDB database that holds projects, autosaved copies and damaged copies. */
export const PROJECT_DATABASE_NAME = STORAGE_PREFIX;

/** localStorage key holding the id of the project that was open, so a reload returns to it. */
export const CURRENT_PROJECT_STORAGE_KEY = `${STORAGE_PREFIX}.current-project.v1`;
