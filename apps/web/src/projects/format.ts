// Small pure helpers for the project layer: names, times and file names.
import { checkName, MAX_NAME_LENGTH, safeFileStem, type Outcome } from '@cad/persistence';

/** The name of a project made with New. */
export const UNTITLED_NAME = 'Untitled part';

/** "Bracket (copy)", shortened so that it stays within the name limit. */
export function copyNameFor(name: string): string {
  const suffix = ' (copy)';
  const base = name.trim().slice(0, MAX_NAME_LENGTH - suffix.length);
  return checkName(`${base}${suffix}`).ok ? `${base}${suffix}` : UNTITLED_NAME;
}

/** Checks a name typed by the user. Returns the trimmed name, or the reason in words. */
export function validName(raw: string): Outcome<string> {
  return checkName(raw);
}

/** Time for lists and copies: today as the clock time, older as a date and time. Never throws. */
export function formatWhen(iso: string, now: Date = new Date()): string {
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return 'time unknown';
  const sameDay = when.toDateString() === now.toDateString();
  if (sameDay) return `today ${when.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  return when.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** The download name of a project: its name made safe for a file system, plus the configured extension. */
export function projectFileName(name: string, extension: string): string {
  return `${safeFileStem(name)}${extension}`;
}

/** Plural helper: "1 copy", "3 copies". */
export function countWords(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}
