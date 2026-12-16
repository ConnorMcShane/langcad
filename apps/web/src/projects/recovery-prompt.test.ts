import { describe, expect, it } from 'vitest';
import type { RecoveryCandidate } from '@cad/persistence';
import { copiesToPrompt } from './recovery-prompt';

function copy(id: string, savedAt: string): RecoveryCandidate {
  return { id, savedAt } as unknown as RecoveryCandidate;
}

const SAVED = '2026-12-16T16:41:00.000Z';
const NEVER_SEEN = () => false;

describe('copiesToPrompt', () => {
  it('prompts for nothing when every copy is older than the saved file', () => {
    const copies = [copy('a', '2026-12-16T16:25:00.000Z'), copy('b', '2026-12-16T16:25:30.000Z')];
    expect(copiesToPrompt(copies, SAVED, NEVER_SEEN)).toEqual([]);
  });

  it('prompts for a copy newer than the saved file', () => {
    const copies = [copy('old', '2026-12-16T16:25:00.000Z'), copy('new', '2026-12-16T16:50:00.000Z')];
    expect(copiesToPrompt(copies, SAVED, NEVER_SEEN).map((c) => c.id)).toEqual(['new']);
  });

  it('prompts for a copy saved at the same moment as the file: it may be unsaved work', () => {
    expect(copiesToPrompt([copy('same', SAVED)], SAVED, NEVER_SEEN).map((c) => c.id)).toEqual(['same']);
  });

  it('does not prompt for a copy the user has already seen', () => {
    const copies = [copy('new', '2026-12-16T16:50:00.000Z')];
    expect(copiesToPrompt(copies, SAVED, () => true)).toEqual([]);
  });

  it('asks when the saved time cannot be read', () => {
    const copies = [copy('a', '2026-12-16T16:25:00.000Z')];
    expect(copiesToPrompt(copies, 'not a time', NEVER_SEEN).map((c) => c.id)).toEqual(['a']);
  });
});
