import { STATUSES, STATUS_LABEL, type Status } from './status';

/** A shape per status, so the status reads without colour. The word always sits beside it. */
export function StatusShape({ status }: { status: Status }) {
  return (
    <svg className={`shape shape-${status}`} viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false">
      {status === 'live' && <circle cx="6" cy="6" r="5" fill="currentColor" />}
      {status === 'built' && <circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" strokeWidth="1.5" />}
      {status === 'building' && (
        <>
          <circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M6 1.75 A4.25 4.25 0 0 1 6 10.25 Z" fill="currentColor" />
        </>
      )}
      {status === 'engine' && <path d="M6 0.8 L11.2 6 L6 11.2 L0.8 6 Z" fill="none" stroke="currentColor" strokeWidth="1.5" />}
      {status === 'planned' && (
        <circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2 1.6" />
      )}
    </svg>
  );
}

/** Shape and words for one status. */
export function StatusTag({ status }: { status: Status }) {
  return (
    <span className={`status status-${status}`}>
      <StatusShape status={status} />
      <span>{STATUS_LABEL[status]}</span>
    </span>
  );
}

export function percent(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 100) : 0;
}

/** One stacked bar, sized by the share of each status. Its words are given by the legend beside it. */
export function StatusBar({ counts, label }: { counts: Record<Status, number>; label: string }) {
  const total = STATUSES.reduce((sum, s) => sum + counts[s], 0);
  return (
    <div className="bar" role="img" aria-label={label}>
      {total > 0 &&
        STATUSES.map((s) =>
          counts[s] > 0 ? <span key={s} className={`bar-seg bar-${s}`} style={{ width: `${(counts[s] / total) * 100}%` }} /> : null,
        )}
    </div>
  );
}

/** Words for a set of counts, in the status order of the plan. Used in the summary and in each area. */
export function countsSentence(counts: Record<Status, number>): string {
  return STATUSES.filter((s) => counts[s] > 0)
    .map((s) => `${counts[s]} ${STATUS_LABEL[s].toLowerCase()}`)
    .join(', ');
}
