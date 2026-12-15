// The conversation. It is the scroll container, so it can keep the newest text in view while a reply streams.
// It is not a live region: a screen reader hears about a reply once it finishes, through the panel's announcer.

import { useEffect, useRef } from 'react';
import { EmptyState } from '../../ui/EmptyState';
import type { ChatMessage } from '../domain/model';
import { useAssistant, getAssistantStore } from '../store';
import { Markdown } from './Markdown';
import { RetryIcon } from './icons';

export function Transcript() {
  const messages = useAssistant((s) => s.messages);
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const lastText = messages[messages.length - 1]?.text.length ?? 0;

  useEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [messages.length, lastText]);

  const onScroll = () => {
    const el = scroller.current;
    if (el) pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
  };

  const lastFailed = [...messages].reverse().find((m) => m.role === 'assistant' && m.status === 'failed')?.id;

  return (
    <div ref={scroller} className="assistant-transcript" onScroll={onScroll} data-testid="transcript" tabIndex={-1}>
      {messages.length === 0 ? (
        <EmptyState
          icon="sparkle"
          title="Ask a general CAD question"
          body="This assistant can discuss CAD and design, and read the text and images you send. It cannot see or change your model yet, so it will not pretend to."
        />
      ) : (
        <ol className="assistant-messages" aria-label="Conversation">
          {messages.map((m) => (
            <MessageRow key={m.id} message={m} canRetry={m.id === lastFailed} />
          ))}
        </ol>
      )}
    </div>
  );
}

function MessageRow({ message, canRetry }: { message: ChatMessage; canRetry: boolean }) {
  const turnActive = useAssistant((s) => s.turn !== undefined);
  const isUser = message.role === 'user';
  const streaming = message.status === 'streaming';
  return (
    <li className={`assistant-msg is-${message.role} is-${message.status}`} data-testid={`message-${message.role}`} data-status={message.status}>
      <div className="assistant-msg-head">
        <span className="assistant-msg-role">{isUser ? 'You' : 'Assistant'}</span>
        {message.status === 'stopped' ? <span className="assistant-badge">Stopped</span> : null}
        {message.status === 'failed' ? <span className="assistant-badge is-error">Failed</span> : null}
      </div>

      {message.images.length > 0 ? (
        <ul className="assistant-thumbs" aria-label="Attached images">
          {message.images.map((img) => (
            <li key={img.id}>
              <img src={img.previewUrl} alt={`Attached image: ${img.name}`} className="assistant-thumb" />
            </li>
          ))}
        </ul>
      ) : null}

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
        <p className="muted">Stopped before a reply arrived.</p>
      ) : null}

      {message.notices.length > 0 ? (
        <ul className="assistant-notes">
          {message.notices.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}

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
