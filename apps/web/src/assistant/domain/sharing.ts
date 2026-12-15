// Which earlier messages a request may carry. This is the privacy rule, and the store uses it for every request.
//
// A cloud request carries only messages written for that same provider, or messages the user explicitly included for it.
// Switching from one company to another therefore starts a fresh context, and so does switching from a local model to a
// cloud one. A local model stays on this Mac, so a local request may carry everything.

import type { ProviderChoice } from '../protocol/responses';
import { isCloud } from './config';
import type { ChatMessage } from './model';

/** Whether a message may be sent in a request to this provider. */
export function mayBeSentTo(provider: ProviderChoice, m: Pick<ChatMessage, 'origin' | 'sharedWith'>): boolean {
  if (!isCloud(provider)) return true;
  return m.origin === provider || m.sharedWith === provider;
}

/** Messages with something to send (text or images) that would not be sent to this provider. */
export function notSharedWith(provider: ProviderChoice, messages: readonly ChatMessage[]): ChatMessage[] {
  return messages.filter((m) => !mayBeSentTo(provider, m) && (m.text.trim() !== '' || m.images.length > 0) && m.status !== 'streaming');
}

export interface ShareCount {
  messages: number;
  images: number;
}

/** How many messages and images would leave this Mac if the user included the earlier ones for this provider. */
export function countShare(messages: readonly ChatMessage[]): ShareCount {
  return messages.reduce(
    (c, m) => ({ messages: c.messages + 1, images: c.images + m.images.length }),
    { messages: 0, images: 0 },
  );
}
