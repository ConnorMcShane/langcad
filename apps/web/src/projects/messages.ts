// Plain-language wording for the project layer. Every storage state the engine reports has a sentence here, with
// a way forward where there is one. Technical codes stay out of the sentences the user reads.
import type { PersistenceError } from '@cad/persistence';
import type { ProjectMode, StatusView } from './status';

/** The phrase that follows "Not protected: ". Lower case, no full stop. */
export function notProtectedReason(error: PersistenceError): string {
  switch (error.code) {
    case 'QUOTA_EXCEEDED':
      return 'browser storage is full';
    case 'UNAVAILABLE':
      return 'this browser does not allow saving here (private mode, or storage is turned off)';
    case 'BLOCKED':
      return 'another tab holds the project database, or it did not open in time';
    case 'READ_ONLY':
      return 'this project is open in another tab';
    case 'CORRUPT':
    case 'CHECKSUM_MISMATCH':
    case 'MALFORMED':
      return 'the saved file cannot be read';
    case 'NEWER_FORMAT':
      return 'this project was saved by a newer version of the app';
    case 'TOO_LARGE':
      return 'the project is larger than the browser can keep';
    default:
      return 'saving failed' + (error.retryable ? ', and it will be tried again' : '');
  }
}

/** A full sentence that explains a failed operation and what the user can do about it. */
export function operationMessage(error: PersistenceError): string {
  switch (error.code) {
    case 'QUOTA_EXCEEDED':
      return 'Browser storage is full, so this could not be saved. Free some space, or download the project file.';
    case 'UNAVAILABLE':
      return 'This browser does not allow saving here (private mode, or storage is turned off). Download the project file to keep your work.';
    case 'BLOCKED':
      return 'The project database did not open: another tab may hold it. Close other tabs of this app. The app tries again by itself, or press Retry.';
    case 'READ_ONLY':
      return 'This project is open in another tab, so this tab cannot save it. Make a copy to keep your changes here.';
    case 'NOT_FOUND':
      return 'This project no longer exists. It may have been deleted in another tab.';
    case 'INVALID_NAME':
      return error.message.startsWith('the name') ? `Choose another name: ${error.message.replace(/^the name /, '')}.` : 'Choose another name.';
    case 'TOO_LARGE':
      return 'This project is too large to keep in the browser. Remove some parts of the model, or download the project file.';
    case 'NEWER_FORMAT':
      return 'This file was saved by a newer version of the app, so it cannot be opened here. Nothing was changed.';
    case 'MALFORMED':
    case 'CHECKSUM_MISMATCH':
    case 'CORRUPT':
      return 'This file is damaged and cannot be read. Nothing was overwritten.';
    case 'STALE_REVISION':
      return 'A newer version of this project is already stored. Reload the page to see it.';
    case 'UNKNOWN':
      return `Something went wrong while saving: ${error.message}.`;
    default:
      return error.message.charAt(0).toUpperCase() + error.message.slice(1) + '.';
  }
}

/** The status line shown in the top bar. */
export function statusView(input: {
  mode: ProjectMode;
  dirty: boolean;
  saving: boolean;
  /** The start is taking a while. Not an error: the project database may still open. */
  slow?: boolean;
  /** Set when the autosave of an open, writable project has failed. */
  autosaveFailure: PersistenceError | null;
  /** Autosave has stored the current changes in recovery. */
  autosaveStored: boolean;
  /** Plain reason for a project that is not protected, when the mode is not 'writer'. */
  reason: string | null;
}): StatusView {
  if (input.mode === 'starting') {
    return input.slow
      ? { kind: 'starting', text: 'Still opening. Another tab may be using the project database.' }
      : { kind: 'starting', text: 'Opening' };
  }
  if (input.saving) return { kind: 'saving', text: 'Saving' };
  if (input.mode === 'writer') {
    if (input.autosaveFailure) return { kind: 'notProtected', text: `Not protected: ${notProtectedReason(input.autosaveFailure)}.` };
    if (!input.dirty) return { kind: 'saved', text: 'Saved' };
    if (input.autosaveStored) return { kind: 'kept', text: 'Unsaved changes kept on this computer' };
    return { kind: 'saving', text: 'Saving' };
  }
  if (input.mode === 'readOnly') {
    if (input.dirty) return { kind: 'notProtected', text: 'Not protected: this project is open in another tab.' };
    return { kind: 'readOnly', text: 'Read-only: open in another tab' };
  }
  return { kind: 'notProtected', text: `Not protected: ${input.reason ?? 'this project cannot be saved here'}.` };
}
