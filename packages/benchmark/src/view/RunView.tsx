/** @jsxRuntime automatic */
/** @jsxImportSource react */
// One run in full: the marks, why points were lost, and for each task the pictures, the checks, the program and every step.

import type { ReactNode } from 'react';
import { duration, percent, tokens } from '../analysis';
import { CATEGORIES, CATEGORY_LABEL, FAILURE_LABEL, GROUP_LABEL, rightFirstTime, type FailureKind, type Run, type Step, type TaskResult } from '../types';
import { diffLines } from './diff';
import { ScoreBar, Stat, Status, when, type Assets } from './ui';

export function RunView({ run, assets, open }: { readonly run: Run; readonly assets: Assets; /** The task to show opened. */ readonly open?: string }) {
  const s = run.summary;
  return (
    <>
      <dl className="b-stats">
        <Stat label="Overall score" note={run.whole ? 'mean of the categories' : 'not all tasks were run'}>
          <span className="b-hero">{percent(s.score)}</span>
        </Stat>
        <Stat label="Passed" note="every check right">{`${s.all.passed} of ${s.all.total}`}</Stat>
        <Stat label="Right first time" note="passed with one build">{`${run.tasks.filter(rightFirstTime).length} of ${s.all.total}`}</Stat>
        <Stat label="Completed" note="gave a part that builds">{`${s.all.completed} of ${s.all.total}`}</Stat>
        <Stat label="Time" note={`${duration(s.ms / Math.max(1, s.all.taken))} for a task`}>{duration(s.ms)}</Stat>
        <Stat label="Tokens written" note={s.usage ? `${tokens(s.usage.input)} read` : 'not reported'}>{s.usage ? tokens(s.usage.output) : '–'}</Stat>
      </dl>
      <div className="b-columns">
        <section className="b-panel">
          <h2>Scores</h2>
          <table className="b-table">
            <thead>
              <tr>
                <th>Category</th>
                <th>Score</th>
                <th className="is-num">Passed</th>
              </tr>
            </thead>
            <tbody>
              {CATEGORIES.map((c) => {
                const t = s.byCategory[c];
                return t ? (
                  <tr key={c}>
                    <th scope="row">{CATEGORY_LABEL[c]}</th>
                    <td>{t.taken === 0 ? <span className="b-soft">cannot read drawings: 0%</span> : <ScoreBar score={t.score} />}</td>
                    <td className="is-num">{`${t.passed} of ${t.total}`}</td>
                  </tr>
                ) : null;
              })}
              {([['Open tasks', s.open], ['Held-out tasks', s.heldOut]] as const).map(([label, t]) =>
                t ? (
                  <tr key={label} className="b-second">
                    <th scope="row">{label}</th>
                    <td>
                      <ScoreBar score={t.score} />
                    </td>
                    <td className="is-num">{`${t.passed} of ${t.total}`}</td>
                  </tr>
                ) : null,
              )}
            </tbody>
          </table>
        </section>
        <Reasons run={run} />
      </div>
      <section>
        <h2>Tasks</h2>
        {run.tasks.map((t) => (
          <TaskCard key={t.taskId} run={run} task={t} assets={assets} open={open === t.taskId} />
        ))}
      </section>
      <Setup run={run} />
    </>
  );
}

/** Only the open tasks: the held-out ones must not steer the work on the app. */
function Reasons({ run }: { readonly run: Run }) {
  const open = run.tasks.filter((t) => !t.heldOut);
  const kinds = new Map<FailureKind, string[]>();
  const errors = new Map<string, number>();
  for (const t of open) {
    for (const f of t.failures) kinds.set(f, [...(kinds.get(f) ?? []), t.title]);
    for (const [code, n] of Object.entries(t.errors)) errors.set(code, (errors.get(code) ?? 0) + n);
  }
  return (
    <section className="b-panel">
      <h2>Why it lost points</h2>
      <p className="b-soft">Counted over the open tasks.</p>
      {kinds.size === 0 ? <p>It lost none.</p> : null}
      <ul className="b-reasons">
        {[...kinds].sort((a, b) => b[1].length - a[1].length).map(([kind, where]) => (
          <li key={kind} title={where.join(', ')}>
            <span className="b-count">{where.length}</span>
            {FAILURE_LABEL[kind]}
          </li>
        ))}
      </ul>
      {errors.size > 0 ? (
        <>
          <h3>Errors while it worked</h3>
          <ul className="b-reasons">
            {[...errors].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([code, n]) => (
              <li key={code}>
                <span className="b-count">{n}</span>
                <code>{code}</code>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

function TaskCard({ run, task: t, assets, open }: { readonly run: Run; readonly task: TaskResult; readonly assets: Assets; readonly open: boolean }) {
  return (
    <details className="b-task" id={t.taskId} open={open}>
      <summary>
        <Status status={t.status} />
        <span className="b-task-title">
          {t.title}
          {t.heldOut ? <span className="b-tag">held out</span> : null}
        </span>
        <span className="b-soft b-task-kind">{CATEGORY_LABEL[t.category]}</span>
        <ScoreBar score={t.score} />
        <span className="b-num b-soft b-task-time">{t.ms > 0 ? duration(t.ms) : ''}</span>
      </summary>
      <div className="b-task-body">
        {t.unavailable ? <p>{t.unavailable} The task counts as 0.</p> : null}
        {t.heldOut ? (
          <details className="b-sub">
            <summary>Show what happened in this held-out task</summary>
            <p className="b-soft">Held-out tasks show whether a change helps in general. Do not change the app because of what you read here: the task would stop being a fair test.</p>
            <TaskDetail run={run} task={t} assets={assets} />
          </details>
        ) : (
          <TaskDetail run={run} task={t} assets={assets} />
        )}
      </div>
    </details>
  );
}

function TaskDetail({ run, task: t, assets }: { readonly run: Run; readonly task: TaskResult; readonly assets: Assets }) {
  const reasons = t.failures.map((f) => FAILURE_LABEL[f]);
  const drawing = t.drawing ? assets.drawing(t.drawing) : undefined;
  const target = assets.reference(t.taskHash);
  const made = t.picture ? assets.picture(run.id, t.picture) : undefined;
  const wrong = t.checks.filter((c) => !c.pass);
  return (
    <>
      {reasons.length > 0 ? <p className="b-why">{reasons.join(' · ')}</p> : null}
      <div className="b-pictures">
        <Picture src={drawing} label="The drawing it was given" />
        <Picture src={target} label="The right answer" />
        {t.status === 'unavailable' ? null : <Picture src={made} label="What it made" missing="It made no part that builds." />}
      </div>
      {t.checks.length > 0 ? (
        <table className="b-table b-checks">
          <caption>{wrong.length === 0 ? `All ${t.checks.length} checks passed` : `${wrong.length} of ${t.checks.length} checks failed`}</caption>
          <thead>
            <tr>
              <th>Check</th>
              <th>Looks at</th>
              <th>Expected</th>
              <th>Found</th>
              <th className="is-num">Weight</th>
            </tr>
          </thead>
          <tbody>
            {[...wrong, ...t.checks.filter((c) => c.pass)].map((c) => (
              <tr key={c.id}>
                <th scope="row">
                  <Status status={c.pass ? 'passed' : 'failed'} short /> {c.label}
                </th>
                <td className="b-soft">{GROUP_LABEL[c.group]}</td>
                <td>{c.expected}</td>
                <td className={c.pass ? 'b-soft' : 'b-bad'}>{c.actual}</td>
                <td className="is-num">{c.weight}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <Sub title="What it was asked">
        <pre className="b-pre b-wrap">{t.prompt}</pre>
      </Sub>
      {t.program !== null ? (
        <Sub title={t.start !== null ? 'What it changed in the program' : 'Its CAD program'}>
          {t.start !== null ? (
            <pre className="b-pre b-diff">
              {diffLines(t.start, t.program).map((l, i) => (
                <span key={i} className={`is-${l.kind}`}>{`${{ same: ' ', added: '+', removed: '−' }[l.kind]} ${l.text}\n`}</span>
              ))}
            </pre>
          ) : (
            <pre className="b-pre">{t.program}</pre>
          )}
        </Sub>
      ) : null}
      {t.answer ? (
        <Sub title="What it said at the end">
          <pre className="b-pre b-wrap">{t.answer}</pre>
        </Sub>
      ) : null}
      {t.steps.length > 0 ? (
        <Sub title={`Every step (${t.rounds} replies, ${t.builds} builds${t.usage ? `, ${tokens(t.usage.output)} tokens written` : ''})`}>
          <ol className="b-steps">
            {t.steps.map((s, i) => (
              <StepRow key={i} step={s} />
            ))}
          </ol>
        </Sub>
      ) : null}
    </>
  );
}

function StepRow({ step: s }: { readonly step: Step }) {
  const at = <span className="b-num b-soft">{duration(s.at)}</span>;
  if (s.t === 'say') return <li>{at}<pre className="b-pre b-wrap">{s.text}</pre></li>;
  if (s.t === 'note') return <li>{at}<em>{s.text}</em></li>;
  return (
    <li>
      {at}
      <details>
        <summary>
          <code>{s.tool}</code> {s.errors.length > 0 ? <span className="b-bad">{s.errors.join(', ')}</span> : <span className="b-soft">{s.ok ? (s.answer.split('\n')[0] ?? '') : 'refused'}</span>}
        </summary>
        <pre className="b-pre">{s.input}</pre>
        <pre className="b-pre b-wrap">{s.answer}</pre>
      </details>
    </li>
  );
}

function Picture({ src, label, missing }: { readonly src: string | undefined; readonly label: string; readonly missing?: string }) {
  if (!src && !missing) return null;
  return (
    <figure>
      {src ? <img src={src} alt={label} loading="lazy" /> : <div className="b-nothing">{missing}</div>}
      <figcaption>{label}</figcaption>
    </figure>
  );
}

function Sub({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <details className="b-sub">
      <summary>{title}</summary>
      {children}
    </details>
  );
}

/** Everything that is needed to run it again. */
function Setup({ run }: { readonly run: Run }) {
  const v = run.versions;
  const rows: readonly (readonly [string, string])[] = [
    ['Run', run.id],
    ['Started', when(run.startedAt)],
    ['Model', `${run.model.resolved} (${run.model.provider})`],
    ...Object.entries(run.config).map(([k, x]) => [k.charAt(0).toUpperCase() + k.slice(1), x] as const),
    ['Benchmark version', v.benchmark],
    ['CAD language version', v.language],
    ['Guide', v.guide],
    ['App', `${v.app}, commit ${v.commit}${v.dirty ? ' with changes that were not committed' : ''}`],
  ];
  return (
    <section className="b-panel">
      <h2>How it was run</h2>
      <table className="b-table b-setup">
        <tbody>
          {rows.map(([k, x], i) => (
            <tr key={i}>
              <th scope="row">{k}</th>
              <td>{x}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
