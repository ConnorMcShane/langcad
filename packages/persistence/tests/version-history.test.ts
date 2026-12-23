// Version history: the saved versions a project keeps, read back through the repository. A version is kept when an
// autosave replaces it in the journal, so a project's history is the copies its autosaves left behind.
import { describe, expect, it } from 'vitest';
import { docText, writerFor } from './helpers';
import { createMemoryRepository } from '../src/testing';

async function projectWithAutosaves(): Promise<{ h: ReturnType<typeof createMemoryRepository>; id: string }> {
  const h = createMemoryRepository();
  const created = await h.repository.create('Bracket');
  if (!created.ok) throw new Error('setup failed');
  const id = created.value.id;
  const { token } = await writerFor(h, id);
  await h.repository.autosave(token, 1, docText(id, 'Bracket, first', '2026-01-02T10:00:00.000Z'));
  await h.repository.autosave(token, 2, docText(id, 'Bracket, second', '2026-01-03T11:30:00.000Z'));
  await h.repository.autosave(token, 3, docText(id, 'Bracket, third', '2026-01-04T09:15:00.000Z'));
  return { h, id };
}

describe('version history', () => {
  it('lists the kept versions, newest first, with their times and origin only', async () => {
    const { h, id } = await projectWithAutosaves();
    const list = await h.repository.versionHistory(id);
    expect(list.ok).toBe(true);
    if (!list.ok) return;
    expect(list.value.length).toBeGreaterThan(0);
    const times = list.value.map((v) => v.savedAt);
    expect([...times].sort().reverse()).toEqual(times);
    expect(Object.keys(list.value[0]!).sort()).toEqual(['origin', 'savedAt', 'seq']);
  });

  it('restores a kept version as a new project; the original and its history are unchanged', async () => {
    const { h, id } = await projectWithAutosaves();
    const list = await h.repository.versionHistory(id);
    if (!list.ok || list.value.length === 0) throw new Error('no history to restore');
    const pick = list.value[list.value.length - 1]!;
    const restored = await h.repository.restoreVersion(id, pick.seq);
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.value.id).not.toBe(id);
    expect(restored.value.name.startsWith('Bracket (version ')).toBe(true);
    expect(await h.repository.versionHistory(id)).toEqual(list);
  });

  it('leaves out a copy with the same content as the saved project: that is the current version, not an earlier one', async () => {
    const h = createMemoryRepository();
    const created = await h.repository.create('Bracket');
    if (!created.ok) throw new Error('setup failed');
    const id = created.value.id;
    const { token } = await writerFor(h, id);
    await h.repository.save(token, docText(id, 'First save', '2026-01-02T10:00:00.000Z'), 1);
    await h.repository.autosave(token, 2, docText(id, 'Second save', '2026-01-03T10:00:00.000Z'));
    const before = await h.repository.versionHistory(id);
    await h.repository.save(token, docText(id, 'Second save', '2026-01-03T10:00:01.000Z'), 2);
    const after = await h.repository.versionHistory(id);
    if (!before.ok || !after.ok) throw new Error('no history');
    // The autosave was an unsaved change before the save. After it, only the earlier saved files are left.
    expect(before.value.some((v) => v.origin === 'autosave')).toBe(true);
    expect(after.value.length).toBeGreaterThan(0);
    expect(after.value.every((v) => v.origin === 'file')).toBe(true);
  });

  it('refuses a version that is not kept, and an unknown project', async () => {
    const { h, id } = await projectWithAutosaves();
    const missing = await h.repository.restoreVersion(id, 999999);
    expect(!missing.ok && missing.error.code).toBe('NOT_FOUND');
    const unknown = await h.repository.restoreVersion('nope', 1);
    expect(!unknown.ok && unknown.error.code).toBe('NOT_FOUND');
  });
});
