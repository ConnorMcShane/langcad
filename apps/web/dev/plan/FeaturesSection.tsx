import { useMemo, useState } from 'react';
import { countByStatus, type Area, type Feature, type Release } from './parse-plan';
import { StatusBar, StatusTag, countsSentence, percent } from './StatusMark';
import { STATUSES, STATUS_LABEL, type Status } from './status';

type StatusFilter = Status | 'all';

interface FeaturesProps {
  areas: readonly Area[];
  releases: readonly Release[];
}

/** A feature matches when every word of the filter appears in its area, name, note or release. */
export function matchesQuery(f: Feature, releaseName: string, query: string): boolean {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const haystack = [f.area, f.name, f.note, f.release, releaseName].join(' ').toLowerCase();
  return terms.every((t) => haystack.includes(t));
}

export function FeaturesSection({ areas, releases }: FeaturesProps) {
  const [status, setStatus] = useState<StatusFilter>('all');
  const [query, setQuery] = useState('');

  const releaseById = useMemo(() => new Map(releases.map((r) => [r.id, r] as const)), [releases]);
  const allFeatures = useMemo(() => areas.flatMap((a) => a.features), [areas]);
  const totals = countByStatus(allFeatures);
  const total = allFeatures.length;
  const filtersOn = status !== 'all' || query.trim() !== '';

  const visibleAreas = areas
    .map((area) => ({
      area,
      rows: area.features.filter(
        (f) => (status === 'all' || f.status === status) && matchesQuery(f, releaseById.get(f.release)?.name ?? '', query),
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
        <h2 id="features-title">Features</h2>
        <p className="section-note">
          {total} features in {areas.length} {areas.length === 1 ? 'area' : 'areas'}. {totals.live} in your app
          {total > 0 ? ` (${percent(totals.live, total)}%)` : ''}.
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
                placeholder="Filter by feature, note or release"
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
              <section key={area.name} className="area" aria-labelledby={`area-${slug(area.name)}`}>
                <header className="area-head">
                  <h3 id={`area-${slug(area.name)}`}>{area.name}</h3>
                  <p className="area-progress">
                    {counts.live} of {areaTotal} in your app{areaTotal > 0 ? ` (${percent(counts.live, areaTotal)}%)` : ''}
                  </p>
                </header>
                <StatusBar counts={counts} label={`${area.name}: ${countsSentence(counts) || 'no features'}`} />
                <table className="feat-table">
                  <caption className="visually-hidden">{area.name}</caption>
                  <thead>
                    <tr>
                      <th scope="col">Feature</th>
                      <th scope="col">Status</th>
                      <th scope="col">Release</th>
                      <th scope="col">Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((f) => {
                      const rel = releaseById.get(f.release);
                      return (
                        <tr key={f.line}>
                          <td data-label="Feature">{f.name}</td>
                          <td data-label="Status">
                            <StatusTag status={f.status} />
                          </td>
                          <td data-label="Release">
                            <span className="release-cell">
                              {rel ? (
                                <>
                                  <span className="rid">{rel.id}</span> {rel.name}
                                </>
                              ) : (
                                <span className="warn-tag">Unknown release {f.release || '(none)'}</span>
                              )}
                            </span>
                          </td>
                          <td data-label="Note" className="note">
                            {f.note}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </section>
            );
          })}
        </>
      )}
    </section>
  );
}

function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}
