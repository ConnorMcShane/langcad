// Shown for as long as a cloud provider is selected. Messages leave the Mac and may cost money, and the note says so
// without waiting for the first send. It shows what is held back, and, once earlier messages are included, a standing
// line saying so with a way to stop. Every count comes from shareView, the function that builds the request.

import { useMemo } from 'react';
import { isCloud } from '../domain/config';
import { imageCapableFor } from '../domain/gates';
import { shareView } from '../domain/sharing';
import type { ProviderChoice } from '../protocol/responses';
import { useAssistant, getAssistantStore } from '../store';
import { CloudIcon } from './icons';

const NAME: Record<ProviderChoice, string> = { llamacpp: 'this Mac', anthropic: 'Anthropic', openai: 'OpenAI' };

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function CloudNote() {
  const provider = useAssistant((s) => s.provider);
  const messages = useAssistant((s) => s.messages);
  const model = useAssistant((s) => s.model);
  const modelsByProvider = useAssistant((s) => s.modelsByProvider);
  const local = useAssistant((s) => s.local);
  const view = useMemo(() => {
    if (!isCloud(provider)) return undefined;
    return shareView(provider, messages, imageCapableFor({ provider, model, modelsByProvider, local }));
  }, [provider, messages, model, modelsByProvider, local]);
  if (!isCloud(provider) || !view) return null;
  const company = NAME[provider];
  const { held, included } = view;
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
        {included.messages > 0 || included.images > 0 ? (
          <>
            <p data-testid="included-status">
              {plural(included.messages, 'earlier message', 'earlier messages')}
              {included.images > 0 ? ` and ${plural(included.images, 'image', 'images')}` : ''} are included in what {company} receives.
            </p>
            <button type="button" className="btn" data-testid="stop-including" onClick={() => getAssistantStore().getState().stopIncluding()}>
              Stop including them
            </button>
          </>
        ) : null}
        {held.messages > 0 || held.images > 0 ? (
          <>
            <p data-testid="share-status">
              Earlier messages are not shared with {company}: {plural(held.messages, 'message', 'messages')}
              {held.images > 0 ? ` and ${plural(held.images, 'image', 'images')}` : ''} from this conversation stay on this Mac.
            </p>
            <p>
              Including them would send {plural(held.messages, 'message', 'messages')}
              {held.images > 0 ? ` and ${plural(held.images, 'image', 'images')}` : ''} to {company}, a company, with your next message.
            </p>
            <button type="button" className="btn" data-testid="include-earlier" onClick={() => getAssistantStore().getState().includeEarlier()}>
              Include them in messages to {company}
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}
