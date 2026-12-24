import { useMemo } from 'react';
import { PRODUCT_NAME } from '@cad/config';
import { useAnswers } from './answers';
import { dayToIso } from './dates';
import { DecisionsPanel } from './DecisionsPanel';
import { FeaturesSection } from './FeaturesSection';
import { HistorySection } from './HistoryList';
import { LeftSection } from './LeftSection';
import { parsePlan, type Plan } from './parse-plan';

/** The plan, in the order a reader asks: what is left, what do you need from me, what is new, and what is there already. */
export function PlanPage({ source }: { /** The text of docs/PLAN.md. */ source: string }) {
  const plan: Plan = useMemo(() => parsePlan(source), [source]);
  const answers = useAnswers();
  const open = plan.decisions.filter((d) => !answers.last.has(d.id)).length;
  return (
    <div className="plan">
      <a className="skip-link" href="#left">Skip to content</a>
      <header className="plan-header">
        <div className="plan-title">
          <p className="brand">{PRODUCT_NAME}</p>
          <h1>Plan</h1>
          <p className="updated">
            {plan.updated ? (
              <>Last updated <time dateTime={dayToIso(plan.updated.day)}>{dayToIso(plan.updated.day)}{plan.updated.time ? ` ${plan.updated.time}` : ''}</time></>
            ) : (
              <span className="warn-tag">Last update time not readable</span>
            )}
          </p>
        </div>
        <nav className="plan-links" aria-label="Page links">
          {open > 0 ? <a href="#decisions">{open} {open === 1 ? 'question' : 'questions'} for you</a> : null}
          <a href="/">Open the app</a>
          <a href="/benchmarks/">Benchmarks</a>
        </nav>
      </header>
      {plan.problems.length > 0 ? (
        <section className="problems" role="alert" aria-labelledby="problems-title">
          <h2 id="problems-title">{plan.problems.length} {plan.problems.length === 1 ? 'problem' : 'problems'} in docs/PLAN.md</h2>
          <p className="problems-note">Rows with problems are left out until the file is fixed.</p>
          <ul>
            {plan.problems.map((p, i) => (
              <li key={i}><span className="problem-line">{p.line !== null ? `Line ${p.line}` : 'File'}</span><span>{p.message}</span></li>
            ))}
          </ul>
        </section>
      ) : null}
      <main>
        <LeftSection todo={plan.todo} />
        <DecisionsPanel decisions={plan.decisions} answers={answers} />
        <HistorySection history={plan.history} />
        <FeaturesSection areas={plan.areas} />
      </main>
    </div>
  );
}
