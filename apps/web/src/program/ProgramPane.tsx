// The Program pane: the open model as text, editable (ADR-019). It shows the same text a save writes and the assistant edits. A
// change made with the tools appears here at once; an edit here goes in the model with Apply, as one undo step.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import { PRODUCT_NAME } from '@cad/config';
import { languageSkill } from '@cad/document';
import { modelling } from '../modelling/runtime';
import { useWorkspace } from '../state/workspace-store';
import { Icon } from '../ui/Icon';
import { highlightLine } from './highlight';
import { buildProblems, textProblems } from './problems';
import './program.css';

const CHECK_DELAY_MS = 250;

function readProgram(): { text: string; error: string | null } {
  try {
    return { text: modelling.programSource(), error: null };
  } catch (err) {
    return { text: '', error: err instanceof Error ? err.message : 'This model cannot be shown as text.' };
  }
}

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ProgramPane() {
  const revision = useStore(modelling.store, (s) => s.revision);
  const busy = useStore(modelling.store, (s) => s.busy);
  const model = useStore(modelling.store, (s) => s.document);
  const features = useStore(modelling.store, (s) => s.features);
  const close = useWorkspace((s) => s.setProgramOpen);
  const [base, setBase] = useState(readProgram);
  const [draft, setDraft] = useState(base.text);
  const [stale, setStale] = useState(false);
  const [checked, setChecked] = useState(draft);
  const [message, setMessage] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const paint = useRef<HTMLPreElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const dirty = draft !== base.text;

  // The model moved: follow it, unless there are edits here that would be lost.
  const now = useRef({ base, draft });
  now.current = { base, draft };
  useEffect(() => {
    if (busy) return;
    const next = readProgram();
    const { base: old, draft: typed } = now.current;
    if (old.text === next.text && old.error === next.error) return;
    setBase(next);
    if (typed === old.text) setDraft(next.text);
    else if (typed !== next.text) setStale(true);
  }, [revision, busy]);

  useEffect(() => {
    const t = setTimeout(() => setChecked(draft), CHECK_DELAY_MS);
    return () => clearTimeout(t);
  }, [draft]);

  const problems = useMemo(() => {
    const own = textProblems(checked);
    return checked === base.text && own.every((p) => p.severity !== 'error') ? [...own, ...buildProblems(checked, model, features)] : own;
  }, [checked, base.text, model, features]);
  const marks = new Map(problems.map((p) => [p.line, p.severity]));
  const lines = draft.split('\n');

  const apply = async () => {
    if (!dirty || busy) return;
    setMessage(null);
    setChecked(draft);
    const r = await modelling.applyProgram(draft, 'Edit the program', 'user');
    if (!r.ok) {
      setMessage(r.code === 'PROGRAM' ? 'Correct the errors, then apply.' : r.message);
      return;
    }
    setStale(false);
    setDraft(readProgram().text);
  };

  const revert = () => {
    setDraft(base.text);
    setStale(false);
    setMessage(null);
  };

  const goTo = (start: number, line: number) => {
    const el = area.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(start, start);
    const height = el.scrollHeight / Math.max(1, lines.length);
    el.scrollTop = Math.max(0, (line - 3) * height);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void apply();
    } else if (e.key === 'Tab' && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      document.execCommand('insertText', false, '  ');
    } else if (e.key === 'Escape') {
      e.currentTarget.blur();
    }
  };

  const onScroll = () => {
    const el = area.current;
    if (!el) return;
    if (paint.current) paint.current.style.transform = `translate(${-el.scrollLeft}px, ${-el.scrollTop}px)`;
    if (gutter.current) gutter.current.style.transform = `translateY(${-el.scrollTop}px)`;
  };

  const errors = problems.filter((p) => p.severity === 'error').length;
  const status = base.error ?? message ?? (stale && dirty ? 'The model changed since you began. Apply replaces it with this text.' : errors > 0 ? `${errors} ${errors === 1 ? 'error' : 'errors'}` : dirty ? 'Edited, not applied' : 'Same as the model');

  return (
    <section className="program" aria-label="Program" data-testid="program-pane">
      <header className="program-head">
        <strong>Program</strong>
        <span className={`program-status ${errors > 0 || message ? 'is-error' : ''}`} role="status" data-testid="program-status">
          {status}
        </span>
        <span className="program-actions">
          <button type="button" className="btn" onClick={() => void navigator.clipboard.writeText(languageSkill()).then(() => setMessage('The guide is copied. Paste it in any AI chat, and paste the program it writes here.'), () => setMessage('The guide could not be copied.'))} title={`Copies the language guide, so an AI outside ${PRODUCT_NAME} can write programs for it`}>
            Copy AI guide
          </button>
          <button type="button" className="btn" onClick={() => file.current?.click()}>
            Open…
          </button>
          <button type="button" className="btn" onClick={() => download(`${model.name.replace(/[^\w -]+/g, '_') || 'part'}.cad`, draft)}>
            Download
          </button>
          <button type="button" className="btn" disabled={!dirty} onClick={revert} data-testid="program-revert">
            Revert
          </button>
          <button type="button" className="btn btn-primary" disabled={!dirty || busy || errors > 0} onClick={() => void apply()} title="Cmd+Enter or Ctrl+Enter" data-testid="program-apply">
            Apply
          </button>
        </span>
        <button type="button" className="btn btn-quiet program-close" aria-label="Close the program" onClick={() => close(false)}>
          <Icon name="close" />
        </button>
        <input
          ref={file}
          type="file"
          accept=".cad,.txt,text/plain"
          hidden
          data-testid="program-file"
          onChange={(e) => {
            const chosen = e.target.files?.[0];
            e.target.value = '';
            if (chosen) void chosen.text().then(setDraft);
          }}
        />
      </header>
      <div className="program-body">
        <div className="program-gutter" aria-hidden="true">
          <div ref={gutter}>
            {lines.map((_, i) => (
              <span key={i} className={marks.has(i + 1) ? `is-${marks.get(i + 1)}` : undefined}>
                {i + 1}
              </span>
            ))}
          </div>
        </div>
        <div className="program-code">
          <pre ref={paint} aria-hidden="true">
            {lines.map((line, i) => (
              <span key={i} className="program-line">
                {highlightLine(line).map((t, k) => (t.kind === 'plain' ? t.text : <i key={k} className={`tok-${t.kind}`}>{t.text}</i>))}
                {'\n'}
              </span>
            ))}
          </pre>
          <textarea
            ref={area}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setMessage(null);
            }}
            onKeyDown={onKeyDown}
            onScroll={onScroll}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            wrap="off"
            aria-label="Program text"
            data-testid="program-text"
          />
        </div>
      </div>
      {problems.length > 0 ? (
        <ul className="program-problems" aria-label="Problems" data-testid="program-problems">
          {problems.map((p, i) => (
            <li key={i} className={`is-${p.severity}`}>
              <button type="button" onClick={() => goTo(p.start, p.line)}>
                <b>Line {p.line}</b> {p.message}
                {p.hint ? <span> {p.hint}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
