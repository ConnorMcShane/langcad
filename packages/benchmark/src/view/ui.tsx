/** @jsxRuntime automatic */
/** @jsxImportSource react */
// Small pieces that the report and the Benchmarks page share. They hold no state, so the report can be made without a browser.

import type { ReactNode } from 'react';
import { percent } from '../analysis';
import type { TaskStatus } from '../types';

/** Where pictures come from: files beside the page in the app, data inside the file in a report. */
export interface Assets {
  readonly picture: (runId: string, file: string) => string | undefined;
  readonly reference: (taskHash: string) => string | undefined;
  readonly drawing: (file: string) => string | undefined;
}

export const STATUS_WORD: Record<TaskStatus, string> = { passed: 'Passed', partial: 'Partly right', failed: 'Failed', unavailable: 'Not possible' };
const STATUS_MARK: Record<TaskStatus, string> = { passed: '✓', partial: '◐', failed: '✕', unavailable: '–' };

export function Status({ status, short }: { readonly status: TaskStatus; readonly short?: boolean }) {
  return (
    <span className={`b-status is-${status}`}>
      <span aria-hidden="true">{STATUS_MARK[status]}</span>
      <span className={short ? 'b-hidden' : undefined}>{STATUS_WORD[status]}</span>
    </span>
  );
}

export function ScoreBar({ score, label }: { readonly score: number; readonly label?: string }) {
  return (
    <span className="b-scorebar" title={label}>
      <span className="b-track" aria-hidden="true">
        <span className="b-fill" style={{ width: `${score * 100}%` }} />
      </span>
      <span className="b-num">{percent(score)}</span>
    </span>
  );
}

/** The change of a score in points, with a sign and an arrow, so that it does not depend on colour. */
export function Delta({ by }: { readonly by: number }) {
  const points = Math.round(by * 100);
  if (points === 0) return <span className="b-delta">no change</span>;
  return <span className={`b-delta ${points > 0 ? 'is-up' : 'is-down'}`}>{`${points > 0 ? '▲ +' : '▼ −'}${Math.abs(points)}`}</span>;
}

export function Stat({ label, children, note }: { readonly label: string; readonly children: ReactNode; readonly note?: ReactNode }) {
  return (
    <div className="b-stat">
      <dt>{label}</dt>
      <dd>{children}</dd>
      {note ? <dd className="b-stat-note">{note}</dd> : null}
    </div>
  );
}

export function when(iso: string): string {
  const d = new Date(iso);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
