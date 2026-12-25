// Errors of an edit in plain words.

import { EditError, isKernelFailure, plainReason } from '@cad/document';

/** The sentence shown when a change is refused because the document is held. */
export function heldMessage(reason: string): string {
  return `Edits are paused while ${reason}. They can be made again once it is done.`;
}

/** Words for an edit error code. The message is kept for anything not listed, and it never shows internal names. */
export function plainEditMessage(code: string, message: string): string {
  switch (code) {
    case 'BAD_INDEX':
      return 'That position is not in the feature tree.';
    case 'CHANGES_BODY_INPUT':
      return 'Moving the feature there would change the body another feature builds on. Choose a different position.';
    case 'BEFORE_DEPENDENCY':
      return 'That feature uses a feature below this position. Choose a position after it.';
    case 'CYCLE':
      return 'That would make two features depend on each other. Change the references first.';
    case 'BAD_NAME':
      return 'Give the feature a name.';
    case 'NO_SUCH_FEATURE':
      return 'That feature no longer exists.';
    case 'NO_SUCH_PARAMETER':
      return 'That parameter no longer exists.';
    case 'DUPLICATE_NAME':
      return 'Another parameter already has that name.';
    case 'INVALID_NAME':
      return 'Use letters, digits and underscores for a name, and do not start with a digit.';
    case 'PARAMETER_IN_USE':
      return 'This parameter is still used. Remove those uses first.';
    case 'NO_PROFILE':
    case 'NO_TARGET':
      return 'Choose the profile or body this feature needs.';
    default:
      return message;
  }
}

export function errorMessage(err: unknown): { code: string; message: string; likelyCause?: string } {
  if (err instanceof EditError) return { code: err.code, message: plainEditMessage(err.code, err.message) };
  if (isKernelFailure(err)) {
    const cause = (err as { likelyCause?: unknown }).likelyCause;
    // The kernel's own text is for developers: the user gets the plain sentence for its reason.
    return { code: err.code, message: plainReason((err as { reason?: unknown }).reason), ...(typeof cause === 'string' ? { likelyCause: cause } : {}) };
  }
  if (err instanceof Error) return { code: 'INTERNAL', message: err.message };
  return { code: 'INTERNAL', message: String(err) };
}
