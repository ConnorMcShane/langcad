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
