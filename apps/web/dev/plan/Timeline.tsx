import { useRef } from 'react';
import { dayToIso, formatDay, formatDayLong } from './dates';
import type { HistoryEntry, Release } from './parse-plan';
import { StatusShape } from './StatusMark';
import { STATUS_LABEL, type Status } from './status';
import {
  dayCentreFraction,
  groupHistory,
  isEstimate,
  labelSide,
  spanFraction,
  tickDays,
  timeRange,
  type TimeRange,
} from './scale';
import { useElementWidth } from './hooks';

interface TimelineProps {
  releases: readonly Release[];
  history: readonly HistoryEntry[];
  today: number;
}

/** Dates for a release: one day, or a range. */
function datesOf(r: Pick<Release, 'from' | 'to'>): string {
  return r.from === r.to ? formatDayLong(r.from) : `${formatDay(r.from)} to ${formatDay(r.to)}`;
}

function markAlign(fraction: number): string {
  if (fraction < 0.2) return 'tip-start';
  if (fraction > 0.8) return 'tip-end';
  return 'tip-centre';
}

/** Wide screens: one row per release on a day scale, with history marks above the releases. */
export function HorizontalTimeline({ releases, history, today }: TimelineProps) {
  const range: TimeRange = timeRange(releases, history, today);
  const trackRef = useRef<HTMLDivElement>(null);
  const trackWidth = useElementWidth(trackRef);
  const pxPerDay = trackWidth > 0 ? trackWidth / range.days : 0;
  const ticks = trackWidth > 0 ? tickDays(range, pxPerDay, 64) : [];
  const groups = groupHistory(history);
  const todayX = dayCentreFraction(today, range);
  const todayAlignEnd = todayX > 0.85;

  return (
    <div className="tl" aria-label="Timeline by day">
      <div className="tl-row tl-scale">
        <div className="tl-id" aria-hidden="true" />
        <div className="tl-track" ref={trackRef}>
          {ticks.map((day) => (
            <span key={day} className="tl-tick" style={{ left: `${dayCentreFraction(day, range) * 100}%` }}>
              {formatDay(day)}
            </span>
          ))}
        </div>
      </div>
      <div className="tl-body">
        <div className={`tl-today ${todayAlignEnd ? 'today-end' : ''}`} style={{ left: `calc(var(--tl-id) + (100% - var(--tl-id)) * ${todayX})` }} aria-hidden="true">
          <span className="tl-today-label">Today {formatDay(today)}</span>
        </div>

        <div className="tl-row tl-history">
          <div className="tl-id">Landed</div>
          <div className="tl-track">
            {groups.map((g) => {
              const x = dayCentreFraction(g.day, range);
              const label = `${dayToIso(g.day)}: ${g.entries.map((e) => (e.time ? `${e.time} ${e.text}` : e.text)).join('; ')}`;
              return (
                <span key={g.day} className="mark-wrap" style={{ left: `${x * 100}%` }}>
                  <button type="button" className="mark" aria-label={label}>
                    <span className="mark-dot" aria-hidden="true" />
                  </button>
                  <span className={`mark-tip ${markAlign(x)}`} aria-hidden="true">
                    <span className="mark-tip-date">{formatDayLong(g.day)}</span>
                    {g.entries.map((e, i) => (
                      <span key={i} className="mark-tip-line">
                        {e.time ? <span className="mark-tip-time">{e.time} </span> : null}
                        {e.text}
                      </span>
                    ))}
                  </span>
                </span>
              );
            })}
          </div>
        </div>

        {releases.map((r) => {
          const bar = spanFraction(r.from, r.to, range);
          const side = labelSide(bar);
          const estimate = isEstimate(r, today);
          const labelStyle =
            side === 'after'
              ? { left: `${(bar.left + bar.width) * 100}%`, right: 0 }
              : { left: 0, right: `${(1 - bar.left) * 100}%` };
          return (
            <div key={r.id} className="tl-row tl-release">
              <div className="tl-id">{r.id}</div>
              <div className="tl-track">
                <div
                  className={`tl-bar bar-${r.status} ${estimate ? 'is-estimate' : ''}`}
                  style={{ left: `${bar.left * 100}%`, width: `${bar.width * 100}%` }}
                  title={`${r.name}: ${STATUS_LABEL[r.status]}, ${datesOf(r)}${estimate ? ' (estimate)' : ''}`}
                />
                <span className={`tl-label label-${side}`} style={labelStyle}>
                  <span className="tl-name">{r.name}</span>
                  <span className="tl-dates">
                    {datesOf(r)}
                    {estimate ? <span className="estimate-tag">estimate</span> : null}
                  </span>
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Narrow screens: the same releases as one vertical list, with today marked between them. */
export function VerticalTimeline({ releases, today }: Pick<TimelineProps, 'releases' | 'today'>) {
  // Releases are in file order, which is by start date. Today's marker goes before the first release that starts later.
  const later = releases.findIndex((r) => r.from > today);
  const at = later === -1 ? releases.length : later;
  const items: ({ kind: 'release'; r: Release } | { kind: 'today' })[] = [
    ...releases.slice(0, at).map((r) => ({ kind: 'release' as const, r })),
    { kind: 'today' },
    ...releases.slice(at).map((r) => ({ kind: 'release' as const, r })),
  ];

  return (
    <ol className="tv" aria-label="Timeline, in order">
      {items.map((item) =>
        item.kind === 'today' ? (
          <li key="today" className="tv-today">
            Today, {formatDayLong(today)}
          </li>
        ) : (
          <li key={item.r.id} className={`tv-item bar-${item.r.status}`}>
            <span className="tv-dot" aria-hidden="true">
              <StatusShape status={item.r.status as Status} />
            </span>
            <div className="tv-body">
              <h3 className="tv-title">
                {item.r.id} {item.r.name}
              </h3>
              <p className="tv-dates">
                {datesOf(item.r)}
                {isEstimate(item.r, today) ? <span className="estimate-tag">estimate</span> : null}
              </p>
              <p className="tv-status">{STATUS_LABEL[item.r.status]}</p>
              <p className="tv-does">{item.r.does}</p>
            </div>
          </li>
        ),
      )}
    </ol>
  );
}

/** The landed history as a plain list, newest first. Shown under the timeline in both layouts. */
export function HistoryList({ history }: { history: readonly HistoryEntry[] }) {
  const newestFirst = [...history].reverse();
  return (
    <ul className="landed-list">
      {newestFirst.map((h) => (
        <li key={h.line}>
          <time dateTime={dayToIso(h.day)}>
            {dayToIso(h.day)}
            {h.time ? ` ${h.time}` : ''}
          </time>
          <span>{h.text}</span>
        </li>
      ))}
    </ul>
  );
}
