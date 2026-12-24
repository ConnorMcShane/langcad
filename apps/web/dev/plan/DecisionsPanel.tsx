import { useState, type FormEvent } from 'react';
import type { Answers } from './answers';
import { isRecommendedOption, type Decision } from './parse-plan';

/** A box for words, with its own state of sending. */
function Words({ id, label, placeholder, button, answers }: { id: string; label: string; placeholder: string; button: string; answers: Answers }) {
  const [text, setText] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (text.trim() === '') return;
    setState('sending');
    const ok = await answers.send({ id, text });
    setState(ok ? 'sent' : 'failed');
    if (ok) setText('');
  };
  return (
    <form className="words" onSubmit={(e) => void submit(e)}>
      <label className="visually-hidden" htmlFor={`words-${id}`}>{label}</label>
      <textarea id={`words-${id}`} rows={2} maxLength={4000} value={text} placeholder={placeholder} onChange={(e) => { setText(e.target.value); setState('idle'); }} />
      <button type="submit" className="button" disabled={text.trim() === '' || state === 'sending'}>{button}</button>
      <p className="words-state" role="status">{state === 'sent' ? 'Sent.' : state === 'failed' ? 'Not sent. Your words are still here: try again, or say it in the chat.' : ''}</p>
    </form>
  );
}

function Question({ d, answers }: { d: Decision; answers: Answers }) {
  const [failed, setFailed] = useState(false);
  const last = answers.last.get(d.id);
  const choose = async (choice: string): Promise<void> => setFailed(!(await answers.send({ id: d.id, choice })));
  return (
    <article className="question" aria-labelledby={`q-${d.id}`}>
      <h3 id={`q-${d.id}`}>{d.decision}</h3>
      <div className="choices">
        {d.options.map((o) => (
          <button key={o} type="button" className="choice" aria-pressed={last?.choice === o} disabled={!answers.ready} onClick={() => void choose(o)}>
            <span>{o}</span>
            {isRecommendedOption(o, d.recommendation) ? <span className="recommended-tag">Recommended</span> : null}
          </button>
        ))}
      </div>
      {failed ? <p className="words-state" role="alert">Not sent. Try again, or say it in the chat.</p> : null}
      {last ? <p className="answered">You answered: {[last.choice, last.text].filter(Boolean).join('. ')}</p> : null}
      {answers.ready ? <Words id={d.id} label={`Something else about: ${d.decision}`} placeholder="Or say it in your own words" button="Send" answers={answers} /> : null}
    </article>
  );
}

/** Open questions with a button for each answer, and a box for anything else. */
export function DecisionsPanel({ decisions, answers }: { decisions: readonly Decision[]; answers: Answers }) {
  const open = decisions.filter((d) => !answers.last.has(d.id)).length;
  return (
    <section id="decisions" className="section decisions" aria-labelledby="decisions-title">
      <header className="section-head">
        <h2 id="decisions-title">Questions for you</h2>
        <p className="section-note">{open === 0 ? 'Nothing waits for you.' : `${open} open`}</p>
      </header>
      {decisions.map((d) => <Question key={d.id} d={d} answers={answers} />)}
      {answers.ready ? (
        <div className="note-box">
          <h3>Tell me something</h3>
          <Words id="note" label="Feedback on the plan or the app" placeholder="An idea, a fault, a change of order" button="Send" answers={answers} />
        </div>
      ) : (
        <p className="empty">Answers can be sent from here only while the app runs at http://localhost:5173. Otherwise use the chat.</p>
      )}
    </section>
  );
}
