import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { PRODUCT_NAME } from '@cad/config';
import { Logo } from '../src/ui/Logo';
import { byTime, compareRuns, duration, leaderboard, percent, tokens, type Change } from '@cad/benchmark/analysis';
import { CATEGORIES, CATEGORY_LABEL, rightFirstTime, type Run, type RunHead } from '@cad/benchmark/types';
import { RunView } from '@cad/benchmark/view/run';
import { Delta, ScoreBar, Stat, Status, when } from '@cad/benchmark/view/ui';
import { ASSETS, loadRun, RUNS } from './data';
import { parseRoute, to, useHash, type Route } from './route';
import { ScoreChart } from './ScoreChart';

export function BenchmarksPage() {
  const hash = useHash();
  const route = parseRoute(hash);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [hash]);
  return (
    <main className="b-page">
      <header className="b-header">
        <div>
          <p className="b-brand"><Logo size={22} />{PRODUCT_NAME}</p>
          <h1>Benchmarks</h1>
          <p className="b-soft">How well AI models design parts in the CAD language. Fixed checks on the geometry and the program give every mark. No AI judges.</p>
        </div>
        <nav className="b-nav" aria-label="Benchmarks">
          <a href={to.board} aria-current={route.page === 'board' ? 'page' : undefined}>
            Leaderboard
          </a>
          <a href={to.runs} aria-current={route.page === 'runs' ? 'page' : undefined}>
            All runs
          </a>
          <a href="/">Open the app</a>
        </nav>
      </header>
      <Body route={route} />
    </main>
  );
}

function Body({ route }: { readonly route: Route }) {
  if (RUNS.length === 0) return <Empty>There are no runs yet. Start one with: npm run bench -- --model haiku</Empty>;
  switch (route.page) {
    case 'board':
      return <Board />;
    case 'runs':
      return <Runs />;
    case 'model':
      return <Model key={route.key} modelKey={route.key} />;
    case 'run':
      return <OneRun key={route.id} id={route.id} {...(route.task ? { task: route.task } : {})} />;
    case 'compare':
      return <Compare before={route.before} after={route.after} />;
  }
}

const Empty = ({ children }: { readonly children: ReactNode }) => <p className="b-panel">{children}</p>;

function Board() {
  const { version, standings } = leaderboard(RUNS);
  // Tasks on trial are in no whole run yet.
  const categories = CATEGORIES.filter((c) => standings.some(({ run }) => run.summary.byCategory[c]));
  if (standings.length === 0) return <Empty>No run has taken every task yet. Runs with some of the tasks are under “All runs”.</Empty>;
  return (
    <>
      <section className="b-panel">
        <h2>Leaderboard</h2>
        <table className="b-table" data-testid="leaderboard">
          <thead>
            <tr>
              <th className="is-num">#</th>
              <th>Model</th>
              <th>Overall</th>
              {categories.map((c) => (
                <th key={c} className="is-num">
                  {CATEGORY_LABEL[c]}
                </th>
              ))}
              <th className="is-num">Passed</th>
              <th className="is-num">First time</th>
              <th className="is-num">Completed</th>
              <th className="is-num">Time</th>
              <th className="is-num">Tokens written</th>
              <th>Change</th>
            </tr>
          </thead>
          <tbody>
            {standings.map(({ run, previous }, i) => {
              const s = run.summary;
              return (
                <tr key={run.model.key}>
                  <td className="is-num">{i + 1}</td>
                  <th scope="row">
                    <a href={to.model(run.model.key)}>{run.model.label}</a>
                    <div className="b-soft">{run.model.where === 'local' ? 'on this computer' : run.model.provider}</div>
                  </th>
                  <td>
                    <ScoreBar score={s.score} />
                  </td>
                  {categories.map((c) => {
                    const t = s.byCategory[c];
                    return (
                      <td key={c} className="is-num" title={t?.taken === 0 ? 'This model cannot read drawings in this setup' : undefined}>
                        {t ? (t.taken === 0 ? <span className="b-soft">0%, no pictures</span> : percent(t.score)) : '–'}
                      </td>
                    );
                  })}
                  <td className="is-num">{`${s.all.passed} of ${s.all.total}`}</td>
                  <td className="is-num">{`${run.tasks.filter(rightFirstTime).length} of ${s.all.total}`}</td>
                  <td className="is-num">{`${s.all.completed} of ${s.all.total}`}</td>
                  <td className="is-num">{duration(s.ms)}</td>
                  <td className="is-num">{s.usage ? tokens(s.usage.output) : '–'}</td>
                  <td>{previous ? <a href={to.compare(previous.id, run.id)}><Delta by={s.score - previous.summary.score} /></a> : <span className="b-soft">first run</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="b-soft">{`The latest whole run of each model on benchmark ${version}. Overall is the mean of the categories. Passed means every check was right. First time means it passed with the first version it built. Completed means the part builds. Change is against the run before it.`}</p>
      </section>
      <Matrix runs={standings.map((s) => s.run)} />
    </>
  );
}

/** Every task beside every model. */
function Matrix({ runs }: { readonly runs: readonly RunHead[] }) {
  return (
    <section className="b-panel">
      <h2>Side by side</h2>
      <table className="b-table b-matrix" data-testid="matrix">
        <thead>
          <tr>
            <th>Task</th>
            {runs.map((r) => (
              <th key={r.id}>{r.model.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {CATEGORIES.filter((c) => runs[0]!.tasks.some((t) => t.category === c)).map((c) => (
            <Fragment key={c}>
              <tr className="b-cat">
                <th colSpan={runs.length + 1}>{CATEGORY_LABEL[c]}</th>
              </tr>
              {runs[0]!.tasks.filter((t) => t.category === c).map((t) => (
                <tr key={t.taskId}>
                  <th scope="row">
                    {t.title}
                    {t.heldOut ? <span className="b-tag">held out</span> : null}
                  </th>
                  {runs.map((r) => {
                    const own = r.tasks.find((x) => x.taskId === t.taskId);
                    return (
                      <td key={r.id}>
                        {own ? (
                          <a href={to.run(r.id, t.taskId)} style={{ background: `color-mix(in srgb, var(--accent) ${Math.round(own.score * 30)}%, transparent)` }}>
                            <Status status={own.status} short /> {own.status === 'unavailable' ? '' : percent(own.score)}
                          </a>
                        ) : (
                          '–'
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </Fragment>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Model({ modelKey }: { readonly modelKey: string }) {
  const runs = RUNS.filter((r) => r.model.key === modelKey);
  const latest = runs.find((r) => r.whole) ?? runs[0];
  if (!latest) return <Empty>There is no run of this model.</Empty>;
  // A line joins only runs of one suite: scores of different suites do not compare.
  const line = runs.filter((r) => r.whole && r.versions.benchmark === latest.versions.benchmark).sort(byTime);
  const point = (r: RunHead, score: number) => ({ id: r.id, startedAt: r.startedAt, score, note: r.note });
  return (
    <>
      <section>
        <h2>{latest.model.label}</h2>
        <p className="b-soft">{`${latest.model.resolved} · ${latest.model.provider} · ${runs.length} run${runs.length === 1 ? '' : 's'}`}</p>
      </section>
      <dl className="b-stats">
        <Stat label="Latest score" note={when(latest.startedAt)}>
          <span className="b-hero">{percent(latest.summary.score)}</span>
        </Stat>
        <Stat label="Best score" note="whole runs">{line.length > 0 ? percent(Math.max(...line.map((r) => r.summary.score))) : '–'}</Stat>
        <Stat label="Passed" note="latest run">{`${latest.summary.all.passed} of ${latest.summary.all.total}`}</Stat>
        <Stat label="Right first time" note="passed with one build">{`${latest.tasks.filter(rightFirstTime).length} of ${latest.summary.all.total}`}</Stat>
        <Stat label="Time for a task" note="latest run">{duration(latest.summary.ms / Math.max(1, latest.summary.all.taken))}</Stat>
      </dl>
      {line.length > 0 ? (
        <section className="b-panel">
          <h2>{`Scores over time, benchmark ${latest.versions.benchmark}`}</h2>
          <div className="b-charts">
            <ScoreChart title="Overall" points={line.map((r) => point(r, r.summary.score))} />
            {CATEGORIES.filter((c) => line.some((r) => r.summary.byCategory[c])).map((c) => (
              <ScoreChart key={c} title={CATEGORY_LABEL[c]} points={line.map((r) => point(r, r.summary.byCategory[c]?.score ?? 0))} />
            ))}
          </div>
        </section>
      ) : null}
      <RunTable title="Runs of this model" runs={runs} />
      <OneRun id={latest.id} heading="Latest run" />
    </>
  );
}

function Runs() {
  return <RunTable title="All runs" runs={RUNS} showModel />;
}

function RunTable({ title, runs, showModel }: { readonly title: string; readonly runs: readonly RunHead[]; readonly showModel?: boolean }) {
  const [before, setBefore] = useState(runs[1]?.id ?? '');
  const [after, setAfter] = useState(runs[0]?.id ?? '');
  const name = (r: RunHead): string => `${when(r.startedAt)} · ${r.model.label}${r.whole ? '' : ` (${r.tasks.length} tasks)`}`;
  const pick = (label: string, value: string, set: (id: string) => void) => (
    <label>
      {label}{' '}
      <select value={value} onChange={(e) => set(e.target.value)}>
        {runs.map((r) => (
          <option key={r.id} value={r.id}>
            {name(r)}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <section className="b-panel">
      <h2>{title}</h2>
      {runs.length > 1 ? (
        <p className="b-bar">
          {pick('Compare', before, setBefore)}
          {pick('with', after, setAfter)}
          <a href={to.compare(before, after)}>Show what changed</a>
        </p>
      ) : null}
      <table className="b-table" data-testid="run-table">
        <thead>
          <tr>
            <th>Run</th>
            {showModel ? <th>Model</th> : null}
            <th>What was new</th>
            <th>Score</th>
            <th className="is-num">Passed</th>
            <th className="is-num">Time</th>
            <th>Benchmark</th>
            <th>Language</th>
            <th>Guide</th>
            <th>App</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.id}>
              <th scope="row">
                <a href={to.run(r.id)}>{when(r.startedAt)}</a>
                {r.whole ? null : <span className="b-tag">{`${r.tasks.length} tasks`}</span>}
              </th>
              {showModel ? (
                <td>
                  <a href={to.model(r.model.key)}>{r.model.label}</a>
                </td>
              ) : null}
              <td>{r.note}</td>
              <td>
                <ScoreBar score={r.summary.score} />
              </td>
              <td className="is-num">{`${r.summary.all.passed} of ${r.summary.all.total}`}</td>
              <td className="is-num">{duration(r.summary.ms)}</td>
              <td>{r.versions.benchmark}</td>
              <td>{r.versions.language}</td>
              <td>
                <code>{r.versions.guide.slice(0, 6)}</code>
              </td>
              <td>
                <code>{`${r.versions.commit}${r.versions.dirty ? '*' : ''}`}</code>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {runs.some((r) => r.versions.dirty) ? <p className="b-soft">* with changes that were not committed</p> : null}
    </section>
  );
}

function OneRun({ id, task, heading }: { readonly id: string; readonly task?: string; readonly heading?: string }) {
  const [run, setRun] = useState<Run | 'missing' | null>(null);
  useEffect(() => {
    let live = true;
    void (loadRun(id) ?? Promise.resolve('missing' as const)).then((r) => live && setRun(r), () => live && setRun('missing'));
    return () => {
      live = false;
    };
  }, [id]);
  useEffect(() => {
    if (task && run && run !== 'missing') document.getElementById(task)?.scrollIntoView();
  }, [task, run]);
  if (run === null) return <p className="b-soft">Loading the run…</p>;
  if (run === 'missing') return <Empty>This run is not in the record.</Empty>;
  return (
    <>
      <section>
        <h2>{heading ?? <a href={to.model(run.model.key)}>{run.model.label}</a>}</h2>
        <p className="b-soft">{`${when(run.startedAt)}${run.note ? ` · ${run.note}` : ''}`}</p>
      </section>
      <RunView key={task ?? ''} run={run} assets={ASSETS} {...(task ? { open: task } : {})} />
    </>
  );
}

const CHANGE_WORD: Record<Change, string> = { better: 'Better', worse: 'Worse', same: 'The same', added: 'Only in the second', removed: 'Only in the first', taskChanged: 'The task changed' };

function Compare({ before, after }: { readonly before: string; readonly after: string }) {
  const a = RUNS.find((r) => r.id === before);
  const b = RUNS.find((r) => r.id === after);
  if (!a || !b) return <Empty>One of these runs is not in the record.</Empty>;
  const changes = compareRuns(a, b);
  const count = (c: Change): number => changes.filter((x) => x.change === c).length;
  const facts: readonly (readonly [string, (r: RunHead) => string])[] = [
    ['Model', (r) => r.model.label],
    ['What was new', (r) => r.note],
    ['Score', (r) => percent(r.summary.score)],
    ['Open tasks', (r) => (r.summary.open ? percent(r.summary.open.score) : '–')],
    ['Held-out tasks', (r) => (r.summary.heldOut ? percent(r.summary.heldOut.score) : '–')],
    ['Passed', (r) => `${r.summary.all.passed} of ${r.summary.all.total}`],
    ['Right first time', (r) => `${r.tasks.filter(rightFirstTime).length} of ${r.summary.all.total}`],
    ['Time', (r) => duration(r.summary.ms)],
    ['Tokens written', (r) => (r.summary.usage ? tokens(r.summary.usage.output) : '–')],
    ['Benchmark version', (r) => r.versions.benchmark],
    ['CAD language version', (r) => r.versions.language],
    ['Guide', (r) => r.versions.guide],
    ['App', (r) => r.versions.commit],
  ];
  return (
    <>
      <section className="b-panel">
        <h2>Two runs compared</h2>
        <table className="b-table" data-testid="compare-facts">
          <thead>
            <tr>
              <th />
              {[a, b].map((r, i) => (
                <th key={i}>
                  <a href={to.run(r.id)}>{when(r.startedAt)}</a>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {facts.map(([label, of]) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                <td>{of(a)}</td>
                <td>{of(b)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="b-panel">
        <h2>{`${count('better')} better, ${count('worse')} worse, ${count('same')} the same`}</h2>
        <table className="b-table" data-testid="compare-tasks">
          <thead>
            <tr>
              <th>Task</th>
              <th className="is-num">Before</th>
              <th className="is-num">After</th>
              <th className="is-num">Points</th>
              <th>Change</th>
            </tr>
          </thead>
          <tbody>
            {changes.map((c) => (
              <tr key={c.taskId}>
                <th scope="row">
                  {c.title}
                  {c.heldOut ? <span className="b-tag">held out</span> : null}
                </th>
                <td className="is-num">{c.before ? <a href={to.run(a.id, c.taskId)}>{percent(c.before.score)}</a> : '–'}</td>
                <td className="is-num">{c.after ? <a href={to.run(b.id, c.taskId)}>{percent(c.after.score)}</a> : '–'}</td>
                <td className="is-num">{c.before && c.after && c.change !== 'taskChanged' ? <Delta by={c.after.score - c.before.score} /> : '–'}</td>
                <td>{CHANGE_WORD[c.change]}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="b-soft">A model can answer differently each time, so a small change in one task can be chance. The held-out tasks show whether a change helps in general.</p>
      </section>
    </>
  );
}
