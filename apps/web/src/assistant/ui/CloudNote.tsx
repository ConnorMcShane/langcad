// The sharing note, shown for every model. On a cloud model it says what leaves the Mac, what is held back, and what is
// included. On this Mac it says new messages stay here, and still says what earlier messages were sent to a company, and
// whether any are included, so the user can stop the inclusion from here too (ADR-010). Every count comes from the
// sharing functions, the same ones that build the request.

import { useMemo } from 'react';
import { CLOUD_PROVIDERS, isCloud } from '../domain/config';
import { imageCapableFor } from '../domain/gates';
import { includedCompanies, sentToCompanies, shareView } from '../domain/sharing';
import type { ProviderChoice } from '../protocol/responses';
import { useAssistant, getAssistantStore } from '../store';
import { CloudIcon } from './icons';

const NAME: Record<ProviderChoice, string> = { llamacpp: 'this Mac', anthropic: 'Anthropic', openai: 'OpenAI' };

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "Anthropic", or "Anthropic and OpenAI". */
function listNames(providers: readonly ProviderChoice[]): string {
  return providers.map((p) => NAME[p]).join(' and ');
}

/** The standing line for included messages, with the way to stop. Stopping affects future messages only. */
function IncludedStatus({ text }: { text: string }) {
  return (
    <>
      <p data-testid="included-status">{text}</p>
      <button type="button" className="btn" data-testid="stop-including" onClick={() => getAssistantStore().getState().stopIncluding()}>
        Stop including them
      </button>
      <p className="assistant-hint">Stopping affects future messages only. It cannot recall what was already sent.</p>
    </>
  );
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
  const sent = useMemo(() => sentToCompanies(messages), [messages]);
  const included = useMemo(() => includedCompanies(messages), [messages]);

  // Companies that already received earlier messages. The selected company is covered by the cloud text below.
  const sentCompanies = CLOUD_PROVIDERS.filter((p) => sent[p] && p !== provider);
  const sentLine = sentCompanies.length > 0 ? `Earlier messages were sent to ${listNames(sentCompanies)}.` : null;

  if (!isCloud(provider) || !view) {
    const includedLine = included.length > 0 ? `Earlier messages are included in what ${listNames(included)} receives.` : null;
    return (
      <div className="assistant-note" role="note" data-testid="local-note">
        <div className="assistant-note-body">
          <p>
            <strong>New messages stay on this Mac.</strong>
          </p>
          {sentLine ? <p data-testid="sent-status">{sentLine}</p> : null}
          {includedLine ? <IncludedStatus text={includedLine} /> : null}
        </div>
      </div>
    );
  }

  const company = NAME[provider];
  const { held, included: includedNow } = view;
  const cloudIncludedLine =
    includedNow.messages > 0
      ? `${plural(includedNow.messages, 'earlier message', 'earlier messages')}${includedNow.images > 0 ? ` and ${plural(includedNow.images, 'image', 'images')}` : ''} are included in what ${company} receives.`
      : included.length > 0
        ? `Earlier messages are included in what ${listNames(included)} receives.`
        : null;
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
        <p>If you ask the assistant to inspect your CAD model, its feature and parameter summary is also sent to {company}.</p>
        {sentLine ? <p data-testid="sent-status">{sentLine}</p> : null}
        {cloudIncludedLine ? <IncludedStatus text={cloudIncludedLine} /> : null}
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
