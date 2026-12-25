// The message box, attachments and the send or stop control. Enter sends, Shift+Enter starts a new line, Escape
// stops a reply that is running. Images can be attached by button, paste or drop.

import { useEffect, useRef, type ClipboardEvent, type KeyboardEvent } from 'react';
import { IMAGE_LIMITS, formatMegabytes, isPdf } from '../domain/attachments';
import { PdfPicker } from './PdfPicker';
import { DEV_FAULT_MARKER } from '../domain/config';
import { imageCapableFor, sendGate } from '../domain/gates';
import { describeHeld } from '../domain/sharing';
import { useAssistant, getAssistantStore } from '../store';
import type { ConversationStore } from '../store/conversation-store';
import { ToolButton } from '../../ui/ToolButton';
import { Icon } from '../../ui/Icon';
import { ClearIcon, PaperclipIcon, SendIcon, StopIcon } from './icons';

const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,application/pdf,.pdf';
const CONFIRM_NAME = { llamacpp: 'this Mac', anthropic: 'Anthropic', openai: 'OpenAI' } as const;

function gateOf(s: ConversationStore) {
  return sendGate({
    online: s.online,
    backend: s.backend.phase,
    provider: s.provider,
    model: s.model,
    providers: s.providers,
    local: s.local,
    busy: s.turn !== undefined,
    hasText: s.draft.trim() !== '',
    imageCount: s.pendingImages.length,
    imageCapable: imageCapableFor(s),
  });
}

export function Composer() {
  const store = getAssistantStore();
  const draft = useAssistant((s) => s.draft);
  if (import.meta.env.DEV && draft.includes(DEV_FAULT_MARKER)) throw new Error('test fault in the composer');
  const pending = useAssistant((s) => s.pendingImages);
  const confirm = useAssistant((s) => s.confirm);
  const notice = useAssistant((s) => s.notice);
  const attachmentNotice = useAssistant((s) => s.attachmentNotice);
  const turn = useAssistant((s) => s.turn);
  // Selected as the whole state, so every read returns the same object until something changes.
  const state = useAssistant((s) => s);
  const gate = gateOf(state);
  const canAttach = imageCapableFor(state) !== false;
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Grow with the text, up to about six lines.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [draft]);

  const running = turn !== undefined;
  const hasInput = draft.trim() !== '' || pending.length > 0;
  const hint = notice ?? attachmentNotice;
  // Without one known size, a photo gives the shape and not how large it is.
  const sizeless = pending.length > 0 && !/\d/.test(draft);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!running) void store.getState().send();
    } else if (e.key === 'Escape' && running) {
      e.preventDefault();
      store.getState().stop();
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith('image/') || isPdf(f));
    if (files.length === 0) return;
    e.preventDefault();
    void store.getState().addImages(files);
  };

  return (
    <form
      className="assistant-composer"
      onSubmit={(e) => {
        e.preventDefault();
        if (running) store.getState().stop();
        else void store.getState().send();
      }}
    >
      {confirm ? (
        <section className="assistant-confirm" role="group" aria-labelledby="assistant-confirm-text" data-testid="send-confirm">
          <p id="assistant-confirm-text">
            {describeHeld(confirm.provider, { textFrom: confirm.textFrom, images: confirm.images, imageFrom: confirm.imageFrom })}
          </p>
          <div className="assistant-actions-row">
            <button type="button" className="btn" data-testid="confirm-send" onClick={() => void store.getState().confirmSend()}>
              Send to {CONFIRM_NAME[confirm.provider]}
            </button>
            <button type="button" className="btn btn-quiet" data-testid="cancel-send" onClick={() => store.getState().cancelConfirm()}>
              Cancel
            </button>
          </div>
        </section>
      ) : null}
      <PdfPicker />
      {pending.length > 0 ? (
        <ul className="assistant-chips" aria-label="Images to send">
          {pending.map((img) => (
            <li key={img.id} className="assistant-chip">
              <img src={img.previewUrl} alt="" className="assistant-chip-thumb" />
              <span className="assistant-chip-name" title={img.name}>
                {img.name}
              </span>
              <button
                type="button"
                className="icon-only"
                aria-label={`Remove ${img.name}`}
                onClick={() => store.getState().removeImage(img.id)}
              >
                <Icon name="close" size={12} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="assistant-input-row">
        <textarea
          ref={inputRef}
          className="assistant-input"
          aria-label="Message"
          aria-describedby="assistant-composer-hint"
          placeholder="Describe a part, or a change to this one"
          rows={1}
          value={draft}
          data-testid="composer-input"
          onChange={(e) => store.getState().setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
        <div className="assistant-input-actions">
          <ToolButton
            label={canAttach ? `Attach a picture or a PDF (PNG, JPEG, WebP or GIF up to ${formatMegabytes(IMAGE_LIMITS.maxBytes)}, or pages of a PDF)` : 'The selected model cannot read images'}
            onActivate={() => fileRef.current?.click()}
            disabled={!canAttach}
            testId="attach-button"
            tipSide="left"
          >
            <PaperclipIcon />
          </ToolButton>
          <input
            ref={fileRef}
            type="file"
            accept={ACCEPT}
            multiple
            hidden
            data-testid="attach-input"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              if (files.length > 0) void store.getState().addImages(files);
            }}
          />
          {running ? (
            <button type="submit" className="assistant-send is-stop" aria-label="Stop reply" data-testid="stop-reply" disabled={turn?.phase === 'stopping'}>
              <StopIcon />
            </button>
          ) : (
            <button
              type="submit"
              className="assistant-send"
              aria-label="Send message"
              data-testid="send-message"
              disabled={!gate.ok || !hasInput}
            >
              <SendIcon />
            </button>
          )}
        </div>
      </div>

      <p id="assistant-composer-hint" className={`assistant-hint ${hint ? 'is-warning' : ''}`} role={hint ? 'status' : undefined} data-testid="composer-hint">
        {hint ??
          (running
            ? 'Replying. Press Escape or Stop to end the reply.'
            : !gate.ok && (hasInput || state.backend.phase === 'down' || !state.online)
              ? gate.reason
              : sizeless
                ? 'If the picture has no sizes on it, write one that you know, such as the total width.'
                : 'Enter to send, Shift+Enter for a new line.')}
      </p>
    </form>
  );
}

export function ClearButton() {
  const store = getAssistantStore();
  const messages = useAssistant((s) => s.messages.length);
  return (
    <ToolButton
      label="Clear conversation"
      onActivate={() => store.getState().clear()}
      disabled={messages === 0}
      testId="clear-conversation"
      tipSide="below-end"
    >
      <ClearIcon />
    </ToolButton>
  );
}
