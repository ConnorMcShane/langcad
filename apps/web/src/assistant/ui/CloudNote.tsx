// Shown for as long as a cloud provider is selected. Messages leave the Mac and may cost money, and the note says so
// without waiting for the first send. When earlier messages are kept back, it shows how many would leave if the user
// included them, and offers that as a deliberate choice.

import { useMemo } from 'react';
import { isCloud } from '../domain/config';
import { countShare, notSharedWith } from '../domain/sharing';
import { useAssistant, getAssistantStore } from '../store';
import { CloudIcon } from './icons';
import type { ProviderChoice } from '../protocol/responses';

const NAME: Record<ProviderChoice, string> = { llamacpp: 'this Mac', anthropic: 'Anthropic', openai: 'OpenAI' };

export function CloudNote() {
  const provider = useAssistant((s) => s.provider);
  const messages = useAssistant((s) => s.messages);
  const held = useMemo(() => (isCloud(provider) ? notSharedWith(provider, messages) : []), [provider, messages]);
  if (!isCloud(provider)) return null;
  const count = countShare(held);
  const company = NAME[provider];
  return (
    <div className="assistant-note is-cloud" role="note" data-testid="cloud-note">
      <span className="assistant-note-icon">
        <CloudIcon />
      </span>
      <div className="assistant-note-body">
        <p>
          <strong>Messages leave this Mac.</strong> Your messages and attached images go to {company} over the internet, and each reply may be
          charged to your {company} account.
        </p>
        {count.messages > 0 ? (
          <>
            <p data-testid="share-status">
              Earlier messages are not shared with {company}: {count.messages} {count.messages === 1 ? 'message' : 'messages'} and {count.images}{' '}
              {count.images === 1 ? 'image' : 'images'} from this conversation stay on this Mac.
            </p>
            <p>
              Including them would send {count.messages} {count.messages === 1 ? 'message' : 'messages'} and {count.images}{' '}
              {count.images === 1 ? 'image' : 'images'} to {company}, a company, with your next message.
            </p>
            <button
              type="button"
              className="btn"
              data-testid="include-earlier"
              onClick={() => getAssistantStore().getState().includeEarlier()}
            >
              Include them in messages to {company}
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}
