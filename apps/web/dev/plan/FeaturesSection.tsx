import { useState } from 'react';
import { countByStatus, type Area, type Feature } from './parse-plan';
import { StatusTag } from './StatusMark';
import { STATUSES, STATUS_LABEL, type Status } from './status';

type StatusFilter = Status | 'all';

interface FeaturesProps {
  areas: readonly Area[];
}

/** A feature matches when every word of the filter appears in its area, name or note. */
export function matchesQuery(f: Feature, query: string): boolean {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const haystack = [f.area, f.name, f.note].join(' ').toLowerCase();
  return terms.every((t) => haystack.includes(t));
}

export function FeaturesSection({ areas }: FeaturesProps) {
  const [status, setStatus] = useState<StatusFilter>('all');
  const [query, setQuery] = useState('');

  const allFeatures = areas.flatMap((a) => a.features);
  const totals = countByStatus(allFeatures);
  const total = allFeatures.length;
  const filtersOn = status !== 'all' || query.trim() !== '';

  const visibleAreas = areas
    .map((area) => ({
      area,
      rows: area.features.filter(
        (f) => (status === 'all' || f.status === status) && matchesQuery(f, query),
      ),
    }))
    .filter((v) => v.rows.length > 0);
  const shown = visibleAreas.reduce((sum, v) => sum + v.rows.length, 0);

  const clear = () => {
    setStatus('all');
    setQuery('');
  };

  return (
    <section id="features" className="section" aria-labelledby="features-title">
      <header className="section-head">
        <h2 id="features-title">Everything in the app</h2>
        <p className="section-note">
          {totals.live} features. Open an area, or search.
        </p>
      </header>

      {total === 0 ? (
        <p className="empty">No features are listed in the Features section of the plan yet.</p>
      ) : (
        <>
          <div className="filters">
            <div className="chips" role="group" aria-label="Filter by status">
              <button type="button" className="chip" aria-pressed={status === 'all'} onClick={() => setStatus('all')}>
                All <span className="chip-count">{total}</span>
              </button>
              {STATUSES.map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`chip chip-${s}`}
                  aria-pressed={status === s}
                  onClick={() => setStatus(s)}
                >
                  <StatusTag status={s} />
                  <span className="chip-count">{totals[s]}</span>
                </button>
              ))}
            </div>
            <label className="search">
              <span className="visually-hidden">Filter features by text</span>
              <input
                type="search"
                value={query}
                placeholder="Search the features"
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
          </div>

          <p className="result-count" role="status">
            Showing {shown} of {total} features
            {filtersOn ? (
              <>
                {' '}
                <button type="button" className="link-button" onClick={clear}>
                  Clear filters
                </button>
              </>
            ) : null}
          </p>

          {shown === 0 ? (
            <div className="empty-box">
              <p>
                No features match
                {status !== 'all' ? ` “${STATUS_LABEL[status]}”` : ''}
                {query.trim() ? ` and “${query.trim()}”` : ''}.
              </p>
              <button type="button" className="button" onClick={clear}>
                Show all features
              </button>
            </div>
          ) : null}

          {visibleAreas.map(({ area, rows }) => {
            const counts = countByStatus(area.features);
            const areaTotal = area.features.length;
            return (
              <details key={area.name} className="fold area" open={filtersOn || undefined}>
                <summary>{area.name} <span className="area-progress">{counts.live} of {areaTotal} in your app</span></summary>
                <table className="feat-table">
                  <caption className="visually-hidden">{area.name}</caption>
                  <thead>
                    <tr>
                      <th scope="col">Feature</th>
                      <th scope="col">Status</th>
                      <th scope="col">Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((f) => {
                      return (
                        <tr key={f.line}>
                          <td data-label="Feature">{f.name}</td>
                          <td data-label="Status">
                            <StatusTag status={f.status} />
                          </td>
                          <td data-label="Note" className="note">
                            {f.note}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </details>
            );
          })}
        </>
      )}
    </section>
  );
}
