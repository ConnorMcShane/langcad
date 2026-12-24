import { LATER, stepsOf, type Todo } from './parse-plan';
import { StatusShape } from './StatusMark';
import { STATUS_LABEL } from './status';

const done = (items: readonly Todo[]): number => items.filter((t) => t.status === 'live').length;

function Items({ items }: { items: readonly Todo[] }) {
  return (
    <ul className="left-items">
      {items.map((t) => (
        <li key={t.line} className={`left-item status-${t.status}`} data-status={t.status}>
          <StatusShape status={t.status} />
          <span className="left-name">{t.name}<span className="visually-hidden"> ({STATUS_LABEL[t.status]})</span></span>
          <span className="left-gives">{t.gives}</span>
        </li>
      ))}
    </ul>
  );
}

/** What stands between the app of today and a finished one, step by step. */
export function LeftSection({ todo, overall }: { todo: readonly Todo[]; overall: { done: number; total: number; percent: number } }) {
  const steps = stepsOf(todo);
  const needed = steps.filter((s) => s.name !== LATER);
  const later = steps.find((s) => s.name === LATER);
  const items = needed.flatMap((s) => s.items);
  const now = needed.find((s) => done(s.items) < s.items.length);
  return (
    <section id="left" className="section" aria-labelledby="left-title">
      <div className="overall">
        <p className="overall-number" data-testid="overall">{overall.percent}%</p>
        <p className="overall-words"><strong>of the finished app</strong><span>{overall.done} of {overall.total} features done. Each counts as one, and some of those left are large.</span></p>
        <div className="overall-bar" aria-hidden="true"><span style={{ width: `${overall.percent}%` }} /></div>
      </div>
      <header className="section-head">
        <h2 id="left-title">What is left</h2>
        <p className="section-note" data-testid="left-count">{done(items)} of {items.length} done, in {needed.length} steps</p>
      </header>
      <ol className="steps">
        {needed.map((s, i) => {
          const finished = done(s.items) === s.items.length;
          return (
            <li key={s.name} className={`step${s === now ? ' is-now' : ''}${finished ? ' is-done' : ''}`} aria-current={s === now ? 'step' : undefined}>
              <h3><span className="step-no">{i + 1}</span> {s.name}<span className="step-state">{finished ? 'Done' : s === now ? `Now, ${done(s.items)} of ${s.items.length}` : `${done(s.items)} of ${s.items.length}`}</span></h3>
              <Items items={s.items} />
            </li>
          );
        })}
      </ol>
      {later ? (
        <details className="fold">
          <summary>Later, not needed for a finished app ({later.items.length})</summary>
          <Items items={later.items} />
        </details>
      ) : null}
    </section>
  );
}
