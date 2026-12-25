// Which unsaved copy a project continues from when it opens. Only a copy that is not older than the saved file, and that the user
// did not turn down before, holds work of its own: a copy older than the file was superseded by the save. Copies are never removed
// here; the project menu still lists every one.

import type { RecoveryCandidate } from '@cad/persistence';

/** The newest copy with work that is not in the file. An unreadable time of the file counts as older. */
export function copyToContinue(copies: readonly RecoveryCandidate[], savedAt: string, isSeen: (copy: RecoveryCandidate) => boolean): RecoveryCandidate | undefined {
  const saved = Date.parse(savedAt);
  return copies
    // Not older than the file: a copy made at the same moment may be unsaved work.
    .filter((c) => !isSeen(c) && (Number.isNaN(saved) || Date.parse(c.savedAt) >= saved))
    .reduce<RecoveryCandidate | undefined>((best, c) => (best && Date.parse(best.savedAt) >= Date.parse(c.savedAt) ? best : c), undefined);
}
