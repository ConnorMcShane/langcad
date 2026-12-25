import { describe, expect, it } from 'vitest';
import type { RecoveryCandidate } from '@cad/persistence';
import { copyToContinue } from './recovery-prompt';

function copy(id: string, savedAt: string): RecoveryCandidate {
  return { id, savedAt } as unknown as RecoveryCandidate;
}

const SAVED = '2026-12-16T16:41:00.000Z';
const NEVER_SEEN = () => false;

describe('copyToContinue', () => {
  it('continues from none when every copy is older than the saved file', () => {
    const copies = [copy('a', '2026-12-16T16:25:00.000Z'), copy('b', '2026-12-16T16:25:30.000Z')];
    expect(copyToContinue(copies, SAVED, NEVER_SEEN)).toBeUndefined();
  });

  it('continues from the newest copy that is newer than the saved file, in any order', () => {
    const copies = [copy('old', '2026-12-16T16:25:00.000Z'), copy('new', '2026-12-16T16:50:00.000Z'), copy('middle', '2026-12-16T16:45:00.000Z')];
    expect(copyToContinue(copies, SAVED, NEVER_SEEN)?.id).toBe('new');
  });

  it('continues from a copy saved at the same moment as the file: it may be unsaved work', () => {
    expect(copyToContinue([copy('same', SAVED)], SAVED, NEVER_SEEN)?.id).toBe('same');
  });

  it('leaves a copy that the user turned down', () => {
    const copies = [copy('new', '2026-12-16T16:50:00.000Z')];
    expect(copyToContinue(copies, SAVED, () => true)).toBeUndefined();
  });

  it('continues from the copy when the saved time cannot be read', () => {
    const copies = [copy('a', '2026-12-16T16:25:00.000Z')];
    expect(copyToContinue(copies, 'not a time', NEVER_SEEN)?.id).toBe('a');
  });
});
