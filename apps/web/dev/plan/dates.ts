/**
 * Calendar days for the plan page. A day is a whole number: days since 1970-01-01 in UTC, so that a date written as
 * YYYY-MM-DD means the same day in every time zone. "Today" is the local calendar date of the reader.
 */

export const DAY_MS = 86_400_000;

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
/** A plan timestamp: a day, optionally followed by a 24-hour time (2026-12-14 21:06). */
const STAMP = /^(\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}))?$/;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** Parses YYYY-MM-DD into a day number. Returns null for anything that is not a real calendar date. */
export function parseIsoDay(text: string): number | null {
  const m = ISO_DAY.exec(text);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const ms = Date.UTC(year, month - 1, day);
  const d = new Date(ms);
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return ms / DAY_MS;
}

/** Parses a plan timestamp ("2026-12-14" or "2026-12-14 21:06") into its day and optional time. */
export function parseStamp(text: string): { day: number; time: string | null } | null {
  const m = STAMP.exec(text.trim());
  if (!m) return null;
  const day = parseIsoDay(m[1]!);
  if (day === null) return null;
  return { day, time: m[2] ?? null };
}

/** The local calendar day of the reader, as a day number. */
export function localToday(now: Date = new Date()): number {
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / DAY_MS;
}

export function dayToIso(day: number): string {
  const d = new Date(day * DAY_MS);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${d.getUTCFullYear()}-${mm}-${dd}`;
}

/** Short label for a day, such as "Dec 16". */
export function formatDay(day: number): string {
  const d = new Date(day * DAY_MS);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/** Long label for a day with its year, such as "Dec 16, 2026". */
export function formatDayLong(day: number): string {
  const d = new Date(day * DAY_MS);
  return `${formatDay(day)}, ${d.getUTCFullYear()}`;
}
