import { formatDay } from './dates';
import { isRecommendedOption, type Decision } from './parse-plan';

interface DecisionsPanelProps {
  decisions: readonly Decision[];
}

/**
 * Open decisions the user answers in chat. Read-only: nothing here changes the plan. The recommended option is marked
 * in the options and named in its own column.
 */
export function DecisionsPanel({ decisions }: DecisionsPanelProps) {
  return (
    <section id="decisions" className="section decisions" aria-labelledby="decisions-title">
      <header className="section-head">
        <h2 id="decisions-title">Decisions for you</h2>
        {decisions.length > 0 ? (
          <p className="section-note">Answer in chat. The recommended option is marked.</p>
        ) : null}
      </header>
      {decisions.length === 0 ? (
        <p className="empty">No decisions need you right now.</p>
      ) : (
        <div className="decisions-wrap">
          <table className="decisions-table">
            <thead>
              <tr>
                <th scope="col">ID</th>
                <th scope="col">Decision</th>
                <th scope="col">Options</th>
                <th scope="col">Recommendation</th>
                <th scope="col">Asked</th>
              </tr>
            </thead>
            <tbody>
              {decisions.map((d) => (
                <tr key={d.id}>
                  <th scope="row">
                    <span className="rid">{d.id}</span>
                  </th>
                  <td className="decision-text">{d.decision}</td>
                  <td>
                    <ul className="decision-options">
                      {d.options.map((o, i) => {
                        const recommended = isRecommendedOption(o, d.recommendation);
                        return (
                          <li key={i} className={recommended ? 'is-recommended' : undefined} aria-current={recommended ? 'true' : undefined}>
                            <span>{o}</span>
                          </li>
                        );
                      })}
                    </ul>
                  </td>
                  <td className="decision-recommendation">
                    <span className="recommended-tag">Recommended</span>
                    <span className="decision-pick">{d.recommendation}</span>
                  </td>
                  <td className="decision-asked">
                    <time dateTime={String(d.asked.day)}>{formatDay(d.asked.day)}</time>
                    {d.asked.time ? <span className="decision-time"> {d.asked.time}</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
