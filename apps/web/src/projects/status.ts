// Types shared by the project layer and its UI. Kept free of React and of Three.js.

/**
 * How this tab holds the open project.
 *   starting     booting: nothing is known yet
 *   writer       this tab holds the project: it saves and autosaves
 *   readOnly     another tab holds the project: this tab can show and edit in memory, but cannot keep the changes
 *   blocked      the saved file cannot be read: nothing is attached until the user restores a copy or leaves
 *   unprotected  browser storage is not available: edits live in this tab only
 */
export type ProjectMode = 'starting' | 'writer' | 'readOnly' | 'blocked' | 'unprotected';

/** saved: nothing unsaved. kept: unsaved, and autosave has stored it. saving: a save is running or pending. */
export type StatusKind = 'starting' | 'saved' | 'saving' | 'kept' | 'readOnly' | 'notProtected';

export interface StatusView {
  readonly kind: StatusKind;
  /** The words shown in the top bar. Never empty. */
  readonly text: string;
}
