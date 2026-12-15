// Selectors that other parts of the page read from the assistant's state. They take only the fields they need, so
// they can be used with any object that carries them, and they keep the company names in one place.

import { isCloud } from '../domain/config';
import type { ProviderChoice } from '../protocol/responses';
import type { ConversationStore } from './conversation-store';

/** The name a provider goes by in the interface. */
const COMPANY: Record<ProviderChoice, string> = { llamacpp: 'this Mac', anthropic: 'Anthropic', openai: 'OpenAI' };

/**
 * The company that receives the assistant's messages and attached images, for the selected model. Null while the
 * model runs on this computer, so nothing leaves it.
 */
export function sharingCompany(state: Pick<ConversationStore, 'provider'>): string | null {
  return isCloud(state.provider) ? COMPANY[state.provider] : null;
}
