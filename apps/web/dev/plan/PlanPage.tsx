import { useMemo } from 'react';
import { PRODUCT_NAME } from '@cad/config';
import { Logo } from '../../src/ui/Logo';
import { useAnswers } from './answers';
import { dayToIso } from './dates';
import { DecisionsPanel } from './DecisionsPanel';
import { FeaturesSection } from './FeaturesSection';
import { HistorySection } from './HistoryList';
import { LeftSection } from './LeftSection';
import { overallOf, parsePlan, type Plan } from './parse-plan';

/** The plan, in the order a reader asks: what do you need from me, how far is it, what is left, what is new, and what is there already. */
export function PlanPage({ source }: { /** The text of docs/notes/PLAN.md. */ source: string }) {
  const plan: Plan = useMemo(() => parsePlan(source), [source]);
  const answers = useAnswers();
  return (
    <div className="plan">
      <a className="skip-link" href="#decisions">Skip to content</a>
      <header className="plan-header">
        <div className="plan-title">
          <p className="brand"><Logo size={22} />{PRODUCT_NAME}</p>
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
          <a href="/">Open the app</a>
          <a href="/benchmarks/">Benchmarks</a>
        </nav>
      </header>
      {plan.problems.length > 0 ? (
        <section className="problems" role="alert" aria-labelledby="problems-title">
          <h2 id="problems-title">{plan.problems.length} {plan.problems.length === 1 ? 'problem' : 'problems'} in docs/notes/PLAN.md</h2>
          <p className="problems-note">Rows with problems are left out until the file is fixed.</p>
          <ul>
            {plan.problems.map((p, i) => (
              <li key={i}><span className="problem-line">{p.line !== null ? `Line ${p.line}` : 'File'}</span><span>{p.message}</span></li>
            ))}
          </ul>
        </section>
      ) : null}
      <main>
        <DecisionsPanel decisions={plan.decisions} answers={answers} />
        <LeftSection todo={plan.todo} overall={overallOf(plan)} />
        <HistorySection history={plan.history} />
        <FeaturesSection areas={plan.areas} />
      </main>
    </div>
  );
}
