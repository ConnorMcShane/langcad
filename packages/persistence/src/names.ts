import { MAX_NAME_LENGTH } from './limits';
import { failure, ok, type Outcome } from './result';

// Control characters are never allowed in a name, because names become file names and labels.
const CONTROL = /[\u0000-\u001f\u007f]/;
// Bidirectional controls: they make text read differently from its bytes, so a name can pass for
// another file extension. Refused in names and removed from file names.
const BIDI = /[؜‎‏‪-‮⁦-⁩]/g;
// Windows device names. A file called CON or com1.txt cannot be created there.
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

/** Trims a project name and checks its length and characters. */
export function checkName(raw: string): Outcome<string> {
  const name = raw.trim();
  if (name.length === 0) return failure('INVALID_NAME', 'the name is empty');
  if (name.length > MAX_NAME_LENGTH) return failure('INVALID_NAME', `the name is longer than ${MAX_NAME_LENGTH} characters`);
  if (CONTROL.test(name)) return failure('INVALID_NAME', 'the name contains control characters');
  if (/[؜‎‏‪-‮⁦-⁩]/.test(name)) return failure('INVALID_NAME', 'the name contains bidirectional control characters');
  return ok(name);
}

/**
 * A file name stem derived from a project name. Unsafe characters become "-", bidirectional controls
 * are removed, trailing dots and spaces are dropped, reserved Windows device names get a "_" prefix,
 * and "." or ".." (which name directories) become "project".
 */
export function safeFileStem(name: string): string {
  let stem = name
    .replace(BIDI, '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '');
  if (stem === '' || stem === '.' || stem === '..') return 'project';
  if (RESERVED.test(stem)) stem = `_${stem}`;
  return stem.slice(0, 100).replace(/[. ]+$/, '') || 'project';
}
