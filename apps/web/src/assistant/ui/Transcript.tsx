// The conversation. It is the scroll container, so it can keep the newest text in view while a reply streams.
// It is not a live region: a screen reader hears about a reply once it finishes, through the panel's announcer.

import { memo, useEffect, useRef } from 'react';
import { EmptyState } from '../../ui/EmptyState';
import { DEV_FAULT_MARKER, isCloud } from '../domain/config';
import type { ChatMessage } from '../domain/model';
import { mayBeSentTo } from '../domain/sharing';
import type { ProviderChoice } from '../protocol/responses';
import { useAssistant, getAssistantStore } from '../store';
import { ErrorBoundary } from './ErrorBoundary';
import { showPicture } from '../../viewport/picture-store';
import { ChosenSizes } from './ChosenSizes';
import { Markdown } from './Markdown';
import { Steps } from './Steps';
import { RetryIcon } from './icons';

const COMPANY: Record<ProviderChoice, string> = { llamacpp: 'this Mac', anthropic: 'Anthropic', openai: 'OpenAI' };

interface RowProps {
  message: ChatMessage;
  canRetry: boolean;
  /** The last answer: only its sizes are still those of the part. */
  newest: boolean;
  fromPicture: boolean;
  /** Set when the current cloud provider may not receive this message. It is then marked as not shared. */
  notSharedWith: ProviderChoice | undefined;
}

export function Transcript() {
  const messages = useAssistant((s) => s.messages);
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const newest = messages[messages.length - 1];
  const lastText = (newest?.text.length ?? 0) + (newest?.steps?.length ?? 0) * 1e6 + (newest?.sizes ? 0.5 : 0);
  const provider = useAssistant((s) => s.provider);

  useEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [messages.length, lastText]);

  const onScroll = () => {
    const el = scroller.current;
    if (el) pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
  };

  const withPicture = messages.some((m) => m.images.length > 0);
  const lastFailed = [...messages].reverse().find((m) => m.role === 'assistant' && m.status === 'failed')?.id;

  return (
    <div ref={scroller} className="assistant-transcript" onScroll={onScroll} data-testid="transcript" tabIndex={-1}>
      {messages.length === 0 ? (
        <EmptyState
          icon="sparkle"
          title="Describe a part"
          body="Say what to make or change, with sizes, or attach a drawing or a photo. You get a normal part that you can edit by hand."
        />
      ) : (
        <ol className="assistant-messages" aria-label="Conversation">
          {messages.map((m) => (
            <MessageRow key={m.id} message={m} canRetry={m.id === lastFailed} newest={m === newest} fromPicture={withPicture} notSharedWith={isCloud(provider) && !mayBeSentTo(provider, m) ? provider : undefined} />
          ))}
        </ol>
      )}
    </div>
  );
}

/** Renders one message. A failure here shows that message as plain text, and nothing else is affected. */
export const MessageRow = memo(function MessageRow({ message, canRetry, newest, fromPicture, notSharedWith }: RowProps) {
  return (
    <ErrorBoundary fallback={() => <PlainMessage message={message} />}>
      <MessageBody message={message} canRetry={canRetry} newest={newest} fromPicture={fromPicture} notSharedWith={notSharedWith} />
    </ErrorBoundary>
  );
});

function PlainMessage({ message }: { message: ChatMessage }) {
  return (
    <li className={`assistant-msg is-${message.role} is-${message.status}`} data-testid={`message-${message.role}`} data-status={message.status}>
      <div className="assistant-msg-head">
        <span className="assistant-msg-role">{message.role === 'user' ? 'You' : 'Assistant'}</span>
      </div>
      <p className="assistant-plain" data-testid="message-plain">{message.text}</p>
    </li>
  );
}

function MessageBody({ message, canRetry, newest, fromPicture, notSharedWith }: RowProps) {
  if (import.meta.env.DEV && message.text.includes(DEV_FAULT_MARKER)) throw new Error('test fault in a message');
  const turnActive = useAssistant((s) => s.turn !== undefined);
  const isUser = message.role === 'user';
  const streaming = message.status === 'streaming';
  return (
    <li className={`assistant-msg is-${message.role} is-${message.status}`} data-testid={`message-${message.role}`} data-status={message.status}>
      <div className="assistant-msg-head">
        <span className="assistant-msg-role">{isUser ? 'You' : 'Assistant'}</span>
        {message.status === 'stopped' ? <span className="assistant-badge">Stopped</span> : null}
        {message.status === 'failed' ? <span className="assistant-badge is-error">Failed</span> : null}
        {notSharedWith ? (
          <span className="assistant-badge" data-testid="not-shared">
            Not shared with {COMPANY[notSharedWith]}
          </span>
        ) : null}
      </div>

      {message.images.length > 0 ? (
        <ul className="assistant-thumbs" aria-label="Attached images">
          {message.images.map((img) => (
            <li key={img.id}>
              <button type="button" className="assistant-compare" title="Compare the part with this picture" onClick={() => showPicture(img.previewUrl, img.name)}>
                <img src={img.previewUrl} alt={`Attached image: ${img.name}`} className="assistant-thumb" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {message.steps?.length ? <Steps steps={message.steps} /> : null}

      {isUser ? (
        message.text !== '' ? <p className="assistant-user-text">{message.text}</p> : null
      ) : streaming && message.text === '' ? (
        <p className="assistant-thinking">
          <span>Replying</span>
          <span className="assistant-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        </p>
      ) : message.text !== '' ? (
        <>
          <Markdown source={message.text} />
          {streaming ? <span className="assistant-caret" aria-hidden="true" /> : null}
        </>
      ) : message.status === 'stopped' ? (
        <p className="assistant-muted-text">Stopped before a reply arrived.</p>
      ) : null}

      {message.notices.length > 0 ? (
        <ul className="assistant-notes">
          {message.notices.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}

      {newest && message.sizes ? <ChosenSizes sizes={message.sizes} fromPicture={fromPicture} /> : null}

      {message.error ? (
        <div className="assistant-error" data-testid="reply-error">
          <p>{message.error.message}</p>
          {canRetry && message.error.retryable ? (
            <button type="button" className="btn" disabled={turnActive} onClick={() => void getAssistantStore().getState().retry()} data-testid="retry-reply">
              <RetryIcon /> Try again
            </button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
