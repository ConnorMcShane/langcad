// How long a notice stays on screen. A plain confirmation (tone info, no action) goes away by itself after a few seconds.
// A warning, an error, or any notice with an action stays until the user closes it.

import type { Notice } from './project-controller';

/** The time a notice stays, in ms, or null when it stays until it is closed. */
export function autoDismissMs(notice: Pick<Notice, 'tone' | 'actions'>): number | null {
  return notice.tone === 'info' && notice.actions.length === 0 ? PLAIN_NOTICE_MS : null;
}

export const PLAIN_NOTICE_MS = 5000;
