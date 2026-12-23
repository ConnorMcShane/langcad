// One line over the runs of a model: a score from 0 to 100%. One series for each chart, so the title names it.

import { useState } from 'react';
import { percent } from '@cad/benchmark/analysis';
import { when } from '@cad/benchmark/view/ui';
import { to } from './route';

export interface Point {
  readonly id: string;
  readonly startedAt: string;
  readonly score: number;
  readonly note: string;
}

const W = 280;
const H = 130;
const LEFT = 34;
const TOP = 12;
const BOTTOM = 22;

export function ScoreChart({ title, points }: { readonly title: string; readonly points: readonly Point[] }) {
  const [at, setAt] = useState<number | null>(null);
  const x = (i: number): number => (points.length === 1 ? (LEFT + W) / 2 : LEFT + 8 + (i * (W - LEFT - 20)) / (points.length - 1));
  const y = (s: number): number => TOP + (1 - s) * (H - TOP - BOTTOM);
  const last = points.length - 1;
  const shown = at === null ? undefined : points[at];
  return (
    <figure className="b-chart">
      <h3>{title}</h3>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}: ${points.map((p) => `${when(p.startedAt)} ${percent(p.score)}`).join(', ')}`} onPointerLeave={() => setAt(null)}>
        {[0, 0.5, 1].map((s) => (
          <g key={s}>
            <line x1={LEFT} x2={W} y1={y(s)} y2={y(s)} stroke="var(--border)" />
            <text x={LEFT - 6} y={y(s) + 4} textAnchor="end">
              {percent(s)}
            </text>
          </g>
        ))}
        <polyline points={points.map((p, i) => `${x(i)},${y(p.score)}`).join(' ')} fill="none" stroke="var(--accent-strong)" strokeWidth={2} strokeLinejoin="round" />
        {points.map((p, i) => (
          <a key={p.id} href={to.run(p.id)} aria-label={`Run of ${when(p.startedAt)}: ${percent(p.score)}`} onPointerEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)}>
            <rect x={x(i) - 12} y={TOP - 8} width={24} height={H - TOP} fill="transparent" />
            <circle cx={x(i)} cy={y(p.score)} r={at === i ? 6 : 4.5} fill="var(--accent-strong)" stroke="var(--bg-panel)" strokeWidth={2} />
          </a>
        ))}
        <text x={x(last)} y={y(points[last]!.score) + (points[last]!.score > 0.85 ? 18 : -10)} textAnchor="middle" style={{ fill: 'var(--text)' }}>
          {percent(points[last]!.score)}
        </text>
        <text x={LEFT} y={H - 4}>
          {points[0]!.startedAt.slice(0, 10)}
        </text>
        {points[0]!.startedAt.slice(0, 10) !== points[last]!.startedAt.slice(0, 10) ? (
          <text x={W} y={H - 4} textAnchor="end">
            {points[last]!.startedAt.slice(0, 10)}
          </text>
        ) : null}
      </svg>
      {shown && at !== null ? (
        <div className="b-tip" style={{ left: `${(x(at) / W) * 100}%`, top: `calc(${(y(shown.score) / H) * 100}% + 12px)` }}>
          <strong>{percent(shown.score)}</strong> <span className="b-soft">{when(shown.startedAt)}</span>
          {shown.note ? <div>{shown.note}</div> : null}
        </div>
      ) : null}
    </figure>
  );
}
