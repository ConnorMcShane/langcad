import { dayToIso } from './dates';
import type { HistoryEntry } from './parse-plan';

const NEW = 5;

function List({ entries }: { entries: readonly HistoryEntry[] }) {
  return (
    <ul className="landed-list">
      {entries.map((h) => (
        <li key={h.line}>
          <time dateTime={dayToIso(h.day)}>{dayToIso(h.day)}{h.time ? ` ${h.time}` : ''}</time>
          <span>{h.text}</span>
        </li>
      ))}
    </ul>
  );
}

/** What landed, newest first: the last few open, the rest folded. */
export function HistorySection({ history }: { history: readonly HistoryEntry[] }) {
  const stamp = (h: HistoryEntry): string => `${dayToIso(h.day)} ${h.time ?? ''}`;
  const newest = [...history].sort((a, b) => stamp(b).localeCompare(stamp(a)));
  return (
    <section id="landed" className="section" aria-labelledby="landed-title">
      <header className="section-head"><h2 id="landed-title">Just landed</h2></header>
      {newest.length === 0 ? <p className="empty">No history entries yet.</p> : <List entries={newest.slice(0, NEW)} />}
      {newest.length > NEW ? (
        <details className="fold">
          <summary>Everything before that ({newest.length - NEW})</summary>
          <List entries={newest.slice(NEW)} />
        </details>
      ) : null}
    </section>
  );
}
