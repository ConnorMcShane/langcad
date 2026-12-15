// The one privacy rule (ADR-010), in a module with no imports from the rest of the assistant so every layer can use it.
// A local request may carry any message. A cloud request carries only messages written for that provider, or explicitly
// included for it.

import type { ProviderChoice } from '../protocol/responses';
import { isCloud } from './config';

/** Whether a message may be sent in a request to this provider. */
export function mayBeSentTo(provider: ProviderChoice, m: { origin: ProviderChoice; sharedWith?: ProviderChoice }): boolean {
  if (!isCloud(provider)) return true;
  return m.origin === provider || m.sharedWith === provider;
}
