/**
 * Layout maths for the timeline. Pure functions, so the chart and the vertical list agree and the rules can be tested.
 * Positions are fractions (0 to 1) of the chart width, so the chart needs no pixel measurement.
 */
import type { HistoryEntry, Release } from './parse-plan';

export interface TimeRange {
  /** First and last day shown, both inclusive. */
  start: number;
  end: number;
  /** Number of days shown: end - start + 1. */
  days: number;
}

/** Covers every release, history day and today, with one spare day at each end so bars never touch the edge. */
export function timeRange(releases: readonly Release[], history: readonly HistoryEntry[], today: number): TimeRange {
  const days = [today, ...releases.flatMap((r) => [r.from, r.to]), ...history.map((h) => h.day)];
  const start = Math.min(...days) - 1;
  const end = Math.max(...days) + 1;
  return { start, end, days: end - start + 1 };
}

/** Left edge and width of a span of whole days, both inclusive, as fractions of the chart. */
export function spanFraction(from: number, to: number, range: TimeRange): { left: number; width: number } {
  return {
    left: (from - range.start) / range.days,
    width: (to - from + 1) / range.days,
  };
}

/** Centre of a single day, as a fraction of the chart. Used for today's line and history marks. */
export function dayCentreFraction(day: number, range: TimeRange): number {
  return (day - range.start + 0.5) / range.days;
}

/**
 * The gap between two day labels, in days, so that labels are at least minSpacingPx apart. Steps are whole days
 * that read well (1, 2, 3, 7, 14, 28).
 */
export function tickStep(pxPerDay: number, minSpacingPx: number): number {
  for (const step of [1, 2, 3, 7, 14, 28]) {
    if (step * pxPerDay >= minSpacingPx) return step;
  }
  return 28;
}

/** Day numbers that get a label on the axis. */
export function tickDays(range: TimeRange, pxPerDay: number, minSpacingPx: number): number[] {
  const step = tickStep(pxPerDay, minSpacingPx);
  const out: number[] = [];
  for (let d = range.start; d <= range.end; d++) {
    if ((d - range.start) % step === 0) out.push(d);
  }
  return out;
}

/**
 * Which side of its bar a release label goes on: the side with more free room. Keeps labels from running off the
 * chart at either end, and from crossing the bar.
 */
export function labelSide(bar: { left: number; width: number }): 'after' | 'before' {
  const freeAfter = 1 - (bar.left + bar.width);
  const freeBefore = bar.left;
  return freeAfter >= freeBefore ? 'after' : 'before';
}

/** A release is an estimate until it is in the app: its end date is still ahead of the reader's today. */
export function isEstimate(release: Pick<Release, 'status' | 'to'>, today: number): boolean {
  return release.status !== 'live' && release.to > today;
}

/** History entries grouped by day, in file (chronological) order. Each group becomes one mark on the axis. */
export function groupHistory(history: readonly HistoryEntry[]): { day: number; entries: HistoryEntry[] }[] {
  const byDay = new Map<number, HistoryEntry[]>();
  for (const h of history) {
    const list = byDay.get(h.day);
    if (list) list.push(h);
    else byDay.set(h.day, [h]);
  }
  return [...byDay.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([day, entries]) => ({ day, entries }));
}
