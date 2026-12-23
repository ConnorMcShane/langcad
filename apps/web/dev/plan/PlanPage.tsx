import { useMemo, useState } from 'react';
import { PRODUCT_NAME } from '@cad/config';
import { dayToIso, localToday } from './dates';
import { DecisionsPanel } from './DecisionsPanel';
import { FeaturesSection } from './FeaturesSection';
import { NowSection } from './NowSection';
import { parsePlan, countByStatus, type Plan } from './parse-plan';
import { StatusBar, StatusShape, percent } from './StatusMark';
import { STATUSES, STATUS_LABEL } from './status';
import { HistoryList, HorizontalTimeline, VerticalTimeline } from './Timeline';
import { useMediaQuery } from './hooks';

/** Below this width the timeline becomes a vertical list. */
const NARROW_QUERY = '(max-width: 720px)';

interface PlanPageProps {
  /** The text of docs/PLAN.md. */
  source: string;
  /** Reader's today. Defaults to the local date when the page loads. */
  today?: number;
}

export function PlanPage({ source, today: todayOverride }: PlanPageProps) {
  const plan: Plan = useMemo(() => parsePlan(source), [source]);
  const [today] = useState(() => todayOverride ?? localToday());
  const narrow = useMediaQuery(NARROW_QUERY);

  const features = plan.areas.flatMap((a) => a.features);
  const counts = countByStatus(features);
  const total = features.length;

  return (
    <div className="plan">
      <a className="skip-link" href="#now">
        Skip to content
      </a>
      <header className="plan-header">
        <div className="plan-title">
          <p className="brand">{PRODUCT_NAME}</p>
          <h1>Plan</h1>
          <p className="updated">
            {plan.updated ? (
              <>
                Last updated <time dateTime={dayToIso(plan.updated.day)}>{dayToIso(plan.updated.day)}{plan.updated.time ? ` ${plan.updated.time}` : ''}</time>
              </>
            ) : (
              <span className="warn-tag">Last update time not readable</span>
            )}
            <span className="sep" aria-hidden="true"> · </span>
            <span>Source: docs/PLAN.md</span>
          </p>
        </div>
        <nav className="plan-links" aria-label="Page links">
          <a href="/">Open the app</a>
          <a href="/benchmarks/">Benchmarks</a>
          <a href="/dev/sketch.html">Sketch test page</a>
          <a href="#decisions">Decisions</a>
          <a href="#now">Now</a>
          <a href="#timeline">Timeline</a>
          <a href="#features">Features</a>
        </nav>
      </header>

      <DecisionsPanel decisions={plan.decisions} />

      {plan.problems.length > 0 ? (
        <section className="problems" role="alert" aria-labelledby="problems-title">
          <h2 id="problems-title">
            {plan.problems.length} {plan.problems.length === 1 ? 'problem' : 'problems'} in docs/PLAN.md
          </h2>
          <p className="problems-note">Rows with problems are left out of the counts and the timeline until the file is fixed.</p>
          <ul>
            {plan.problems.map((p, i) => (
              <li key={i}>
                {p.line !== null ? <span className="problem-line">Line {p.line}</span> : <span className="problem-line">File</span>}
                <span>{p.message}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="summary" aria-labelledby="summary-title">
        <h2 id="summary-title" className="visually-hidden">
          Summary
        </h2>
        {total === 0 ? (
          <p className="empty">No features are counted yet.</p>
        ) : (
          <>
            <ul className="counts">
              {STATUSES.map((s) => (
                <li key={s} className={`count count-${s}`}>
                  <span className={`count-label status-${s}`}>
                    <StatusShape status={s} />
                    {STATUS_LABEL[s]}
                  </span>
                  <strong data-testid={`count-${s}`}>{counts[s]}</strong>
                  <span className="count-share">{percent(counts[s], total)}%</span>
                </li>
              ))}
              <li className="count count-total">
                <span className="count-label">All features</span>
                <strong data-testid="count-total">{total}</strong>
              </li>
            </ul>
            <StatusBar
              counts={counts}
              label={STATUSES.map((s) => `${STATUS_LABEL[s]}: ${counts[s]}`).join(', ')}
            />
          </>
        )}
      </section>

      <main>
        <NowSection releases={plan.releases} features={features} today={today} />

        <section id="timeline" className="section" aria-labelledby="timeline-title">
          <header className="section-head">
            <h2 id="timeline-title">Timeline</h2>
            <p className="section-note">
              Solid bars are in your app. Dashed bars are estimates for work still to come. Dots show what landed, on
              the day it landed.
            </p>
          </header>
          {plan.releases.length === 0 ? (
            <p className="empty">No releases are listed in the Releases section of the plan yet.</p>
          ) : narrow ? (
            <VerticalTimeline releases={plan.releases} today={today} />
          ) : (
            <HorizontalTimeline releases={plan.releases} history={plan.history} today={today} />
          )}
          <h3 className="sub-title">Landed so far</h3>
          {plan.history.length === 0 ? (
            <p className="empty">No history entries yet.</p>
          ) : (
            <HistoryList history={plan.history} />
          )}
        </section>

        <FeaturesSection areas={plan.areas} releases={plan.releases} />
      </main>
    </div>
  );
}
