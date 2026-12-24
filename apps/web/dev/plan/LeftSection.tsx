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
export function LeftSection({ todo }: { todo: readonly Todo[] }) {
  const steps = stepsOf(todo);
  const needed = steps.filter((s) => s.name !== LATER);
  const later = steps.find((s) => s.name === LATER);
  const items = needed.flatMap((s) => s.items);
  const now = needed.find((s) => done(s.items) < s.items.length);
  return (
    <section id="left" className="section" aria-labelledby="left-title">
      <header className="section-head">
        <h2 id="left-title">What is left</h2>
        <p className="section-note" data-testid="left-count">{done(items)} of {items.length} done, in {needed.length} steps</p>
      </header>
      <div className="meter" role="img" aria-label={`${done(items)} of ${items.length} done`}>
        {needed.map((s) => (
          <span key={s.name} className="meter-step" style={{ flexGrow: s.items.length }}>
            <span className="meter-fill" style={{ width: `${(100 * done(s.items)) / s.items.length}%` }} />
          </span>
        ))}
      </div>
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
