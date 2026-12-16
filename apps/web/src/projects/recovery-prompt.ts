// When the Unsaved copies dialog opens by itself. Only a copy that is not older than the saved file (and not yet seen in
// this session) is a reason to ask: a copy older than the file was superseded by the save, and must not prompt. Copies
// are never removed here; the project menu still lists every copy.

import type { RecoveryCandidate } from '@cad/persistence';

/** The copies that justify opening the dialog at start. An unreadable saved time keeps the old behaviour (ask). */
export function copiesToPrompt(
  copies: readonly RecoveryCandidate[],
  savedAt: string,
  isSeen: (copy: RecoveryCandidate) => boolean,
): readonly RecoveryCandidate[] {
  const saved = Date.parse(savedAt);
  return copies.filter((c) => {
    if (isSeen(c)) return false;
    if (Number.isNaN(saved)) return true;
    // Not older than the file: a copy made at the same moment may be unsaved work, so it is asked about.
    return Date.parse(c.savedAt) >= saved;
  });
}
