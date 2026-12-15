import { MAX_NAME_LENGTH } from './limits';
import { failure, ok, type Outcome } from './result';

// Control characters are never allowed in a name, because names become file names and labels.
const CONTROL = /[\u0000-\u001f\u007f]/;

/** Trims a project name and checks its length and characters. */
export function checkName(raw: string): Outcome<string> {
  const name = raw.trim();
  if (name.length === 0) return failure('INVALID_NAME', 'the name is empty');
  if (name.length > MAX_NAME_LENGTH) return failure('INVALID_NAME', `the name is longer than ${MAX_NAME_LENGTH} characters`);
  if (CONTROL.test(name)) return failure('INVALID_NAME', 'the name contains control characters');
  return ok(name);
}

/** A file name derived from a project name. Characters that are unsafe on common systems become "-". */
export function safeFileStem(name: string): string {
  const stem = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim();
  return stem.length > 0 ? stem.slice(0, 100) : 'project';
}
