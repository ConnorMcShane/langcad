import { STATUS_LABEL, type Status } from './status';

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
