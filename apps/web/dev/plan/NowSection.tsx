import { formatDay } from './dates';
import { countByStatus, type Feature, type Release } from './parse-plan';
import { StatusTag, countsSentence } from './StatusMark';
import { isEstimate } from './scale';

interface NowProps {
  releases: readonly Release[];
  features: readonly Feature[];
  today: number;
}

/** The releases being built now, one card each, with what the user will be able to do and the features in it. */
export function NowSection({ releases, features, today }: NowProps) {
  const building = releases.filter((r) => r.status === 'building');
  return (
    <section id="now" className="section" aria-labelledby="now-title">
      <header className="section-head">
        <h2 id="now-title">Now</h2>
        <p className="section-note">
          {building.length === 0
            ? 'No release is being built right now.'
            : `${building.length} ${building.length === 1 ? 'release is' : 'releases are'} being built.`}
        </p>
      </header>
      {building.length > 0 ? (
        <div className="now-grid">
          {building.map((r) => {
            const mine = features.filter((f) => f.release === r.id);
            const counts = countByStatus(mine);
            const estimate = isEstimate(r, today);
            return (
              <article key={r.id} className="now-card" aria-labelledby={`now-${r.id}`}>
                <header className="now-card-head">
                  <span className="rid">{r.id}</span>
                  <h3 id={`now-${r.id}`}>{r.name}</h3>
                </header>
                <p className="now-dates">
                  {r.from === r.to ? formatDay(r.from) : `${formatDay(r.from)} to ${formatDay(r.to)}`}
                  {estimate ? <span className="estimate-tag">estimate</span> : null}
                </p>
                <p className="now-does">
                  <span className="label">What you can do</span>
                  {r.does}
                </p>
                <h4 className="now-sub">Features in this release</h4>
                {mine.length === 0 ? (
                  <p className="empty-inline">No features are listed for this release yet.</p>
                ) : (
                  <>
                    <p className="now-summary">{countsSentence(counts)}</p>
                    <ul className="now-features">
                      {mine.map((f) => (
                        <li key={`${f.area}:${f.name}`}>
                          <span className="now-feature-name">{f.name}</span>
                          <StatusTag status={f.status} />
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </article>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
