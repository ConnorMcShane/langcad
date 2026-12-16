// Whether a boolean or a join changed a body, judged from the kernel's history. Shared by the pattern, mirror and combine
// steps, so the features module can use it without importing the pattern module.

import type { HistoryMapping } from '../contracts/kernel';

/** True when a face of either input was split, merged or made by the operation. False: the inputs did not touch. */
export function touches(history: readonly HistoryMapping[]): boolean {
  return history.some((m) => m.from.kind === 'face' && (m.from.input === 0 || m.from.input === 1) && (m.relation === 'generated' || m.relation === 'modified') && m.to.length > 0);
}
