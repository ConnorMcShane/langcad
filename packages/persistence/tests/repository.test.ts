import { describe, expect, it } from 'vitest';
import { serializeProject } from '@cad/document';
import { PROJECT_FILE_EXTENSION } from '../src/limits';
import { emptyDocument } from '../src/repository';
import { createMemoryRepository, type MemoryRepositoryHandle } from '../src/testing';
import { docText, writerFor } from './helpers';
import { readProjectText } from '../src/validate';

/** Creates a project and returns its id, failing the test if the setup fails. */
async function make(h: MemoryRepositoryHandle, name: string): Promise<string> {
  const created = await h.repository.create(name);
  if (!created.ok) throw new Error(`setup failed: ${created.error.message}`);
  return created.value.id;
}

describe('project repository (memory stores)', () => {
  it('creates, lists with name, time and size, and opens a readable project', async () => {
    const h = createMemoryRepository();
    const created = await h.repository.create('  Bracket  ');
    if (!created.ok) throw new Error('create failed');
    expect(created.value.name).toBe('Bracket');
    expect(created.value.sizeBytes).toBeGreaterThan(100);

    const list = await h.repository.list();
    if (!list.ok) throw new Error('list failed');
    expect(list.value).toEqual([{ id: created.value.id, name: 'Bracket', modifiedAt: created.value.modifiedAt, sizeBytes: created.value.sizeBytes }]);

    const opened = await h.repository.open(created.value.id);
    if (!opened.ok) throw new Error('open failed');
    expect(opened.value.saved.status).toBe('ok');
    expect(opened.value.recovery).toBeNull();
    expect(opened.value.notes).toEqual([]);
  });

  it('saves a document and loads back the same text and model', async () => {
    const h = createMemoryRepository();
    const id = await make(h, 'P');
    const { token } = await writerFor(h, id);
    const text = docText(id, 'Edited', '2026-02-02T00:00:00.000Z');
    const saved = await h.repository.save(token, text, 3);
    expect(saved.ok && saved.value.modifiedAt).toBe('2026-02-02T00:00:00.000Z');

    const opened = await h.repository.open(id);
    if (!opened.ok || opened.value.saved.status !== 'ok') throw new Error('expected a readable project');
    expect(opened.value.saved.text).toBe(text);
    expect(opened.value.saved.project.document.name).toBe('Edited');
    expect(opened.value.name).toBe('P');
  });

  it('refuses a bad write and leaves the last good record in place', async () => {
    const h = createMemoryRepository();
    const id = await make(h, 'Good');
    const { token } = await writerFor(h, id);
    const before = await h.projects.loadProject(id);
    const refused = await h.repository.save(token, '{"broken": ', 2);
    expect(!refused.ok && refused.error.code).toBe('MALFORMED');
    expect(await h.projects.loadProject(id)).toEqual(before);
  });

  it('refuses an older revision than the one stored, and accepts the same revision again', async () => {
    const h = createMemoryRepository();
    const id = await make(h, 'Ordered');
    const { token } = await writerFor(h, id);
    expect((await h.repository.save(token, docText(id, 'five'), 5)).ok).toBe(true);
    const before = await h.projects.loadProject(id);
    const older = await h.repository.save(token, docText(id, 'four'), 4);
    expect(!older.ok && older.error.code).toBe('STALE_REVISION');
    expect(await h.projects.loadProject(id)).toEqual(before);
    expect((await h.repository.save(token, docText(id, 'five again'), 5)).ok).toBe(true);
  });

  it('refuses an older revision than an autosave already stored', async () => {
    const h = createMemoryRepository();
    const id = await make(h, 'Autosaved first');
    const { token } = await writerFor(h, id);
    await h.repository.autosave(token, 9, docText(id, 'nine'));
    const refused = await h.repository.save(token, docText(id, 'seven'), 7);
    expect(!refused.ok && refused.error.code).toBe('STALE_REVISION');
  });

  it('renames without touching the model, and refuses bad names', async () => {
    const h = createMemoryRepository();
    const id = await make(h, 'Old');
    const { token } = await writerFor(h, id);
    const before = await h.projects.loadProject(id);
    const renamed = await h.repository.rename(token, 'New name');
    expect(renamed.ok && renamed.value.name).toBe('New name');
    expect((await h.projects.loadProject(id))?.text).toBe(before?.text);

    const blank = await h.repository.rename(token, '   ');
    expect(!blank.ok && blank.error.code).toBe('INVALID_NAME');
    const control = await h.repository.rename(token, 'a\u0007b');
    expect(!control.ok && control.error.code).toBe('INVALID_NAME');
    const tooLong = await h.repository.rename(token, 'x'.repeat(200));
    expect(!tooLong.ok && tooLong.error.code).toBe('INVALID_NAME');
    expect((await h.projects.loadProject(id))?.name).toBe('New name');
  });

  it('duplicates under a new id, and gives the copy its own document id', async () => {
    const h = createMemoryRepository();
    const id = await make(h, 'Source');
    const copy = await h.repository.duplicate(id);
    if (!copy.ok) throw new Error('duplicate failed');
    expect(copy.value.id).not.toBe(id);
    expect(copy.value.name).toBe('Source (copy)');

    const dup = await h.repository.open(copy.value.id);
    if (!dup.ok || dup.value.saved.status !== 'ok') throw new Error('expected a readable copy');
    expect(dup.value.saved.project.document.id).toBe(copy.value.id);
  });

  it('deletes the project and its versions, and keeps damaged copies', async () => {
    const h = createMemoryRepository();
    const id = await make(h, 'Doomed');
    const { token } = await writerFor(h, id);
    await h.repository.autosave(token, 1, docText(id, 'Doomed'));
    await h.projects.saveProject({ id, name: 'Doomed', updatedAt: 'x', text: '{broken' });
    await h.repository.open(id);
    expect((await h.repository.delete(token)).ok).toBe(true);
    const list = await h.repository.list();
    expect(list.ok && list.value).toEqual([]);
    expect(await h.recovery.versions(id)).toEqual([]);
    const damaged = await h.repository.damagedCopies(id);
    expect(damaged.ok && damaged.value.map((d) => d.code)).toEqual(['MALFORMED']);
  });

  it('deletes the project first, and its copies only after that succeeds; a failure for the copies says the project is gone', async () => {
    const h = createMemoryRepository();
    const id = await make(h, 'Ordered delete');
    const { token } = await writerFor(h, id);
    await h.repository.autosave(token, 1, docText(id, 'kept'));
    h.faulty.failWith = 'UNKNOWN';
    const failed = await h.repository.delete(token);
    // The project record is removed first, so it is gone; the copies could not be removed, and the message says so.
    expect(failed.ok).toBe(false);
    expect(failed.ok ? '' : failed.error.message).toMatch(/was deleted, but its unsaved copies could not be removed/);
    expect(await h.projects.loadProject(id)).toBeUndefined();
  });

  it('ready() deletes no stored version, and copies an orphan journal slot into recovery before clearing it', async () => {
    const h = createMemoryRepository();
    const checksumOf = (text: string) => (readProjectText(text) as { ok: true; value: { checksum: string } }).value.checksum;
    const stored = docText('ghost', 'ghost');
    await h.recovery.addVersion({ projectId: 'ghost', sessionId: 's0', revision: 1, checksum: checksumOf(stored), savedAt: 'x', text: stored }, { writerSession: '', keep: 5, reclaim: false });
    const unsaved = docText('ghost', 'ghost, unsaved');
    h.journal.write({ projectId: 'ghost', sessionId: 'dead', revision: 4, checksum: checksumOf(unsaved), savedAt: 'x', text: unsaved });
    const kept = await make(h, 'Alive');
    const { token } = await writerFor(h, kept);
    await h.repository.autosave(token, 1, docText(kept, 'Alive'));
    expect((await h.repository.ready()).ok).toBe(true);
    // The stored version stays. The orphan slot's content is copied into recovery first, then the slot is cleared.
    const ghost = await h.recovery.versions('ghost');
    expect(ghost.map((v) => v.text)).toEqual([stored, unsaved]);
    expect(h.journal.list()).toEqual([]);
  });

  it('imports under a new id each time, and reports the reason for a bad file', async () => {
    const h = createMemoryRepository();
    const text = docText('original-doc', 'From disk');
    const first = await h.repository.importFile(text);
    const second = await h.repository.importFile(text);
    if (!first.ok || !second.ok) throw new Error('import failed');
    expect(first.value.id).not.toBe(second.value.id);
    expect(first.value.name).toBe('From disk');
    const opened = await h.repository.open(second.value.id);
    if (!opened.ok || opened.value.saved.status !== 'ok') throw new Error('expected a readable project');
    expect(opened.value.saved.project.document.id).toBe(second.value.id);

    const newer = await h.repository.importFile(text.replace('"schemaVersion": 1', '"schemaVersion": 7'));
    expect(!newer.ok && newer.error.code).toBe('NEWER_FORMAT');
    const malformed = await h.repository.importFile('not a project');
    expect(!malformed.ok && malformed.error.code).toBe('MALFORMED');
    const list = await h.repository.list();
    expect(list.ok && list.value.length).toBe(2);

    const small = createMemoryRepository({ maxBytes: 100 });
    const tooBig = await small.repository.importFile(text);
    expect(!tooBig.ok && tooBig.error.code).toBe('TOO_LARGE');
  });

  it('exports the stored envelope under the configured extension, and the export imports back', async () => {
    const h = createMemoryRepository();
    const id = await make(h, 'My: part/1');
    const exported = await h.repository.exportFile(id);
    if (!exported.ok) throw new Error('export failed');
    expect(exported.value.filename).toBe(`My- part-1${PROJECT_FILE_EXTENSION}`);
    expect(exported.value.text).toBe((await h.projects.loadProject(id))?.text);
    const roundTrip = await h.repository.importFile(exported.value.text);
    expect(roundTrip.ok).toBe(true);
  });

  it('returns NOT_FOUND for unknown ids, and writes nothing', async () => {
    const h = createMemoryRepository();
    expect((await h.repository.open('nope')).ok).toBe(false);
    const { token } = await writerFor(h, await make(h, 'Other'));
    const forged = { ...token, projectId: 'nope' } as typeof token;
    const save = await h.repository.save(forged, docText('x', 'x'), 1);
    expect(!save.ok).toBe(true);
    expect(await h.recovery.versions('nope')).toEqual([]);
  });

  it('never replaces a record from a newer build', async () => {
    const h = createMemoryRepository();
    const id = await make(h, 'Future');
    const { token } = await writerFor(h, id);
    const newer = JSON.parse(serializeProject(emptyDocument(id, 'Future'), 'x'));
    newer.formatVersion = 42;
    const newerText = JSON.stringify(newer);
    await h.projects.saveProject({ id, name: 'Future', updatedAt: 'x', text: newerText });
    const refused = await h.repository.save(token, docText(id, 'mine'), 1);
    expect(!refused.ok && refused.error.code).toBe('NEWER_FORMAT');
    expect((await h.projects.loadProject(id))?.text).toBe(newerText);
  });

  it('keeps an unreadable saved record as a damaged copy before a save replaces it', async () => {
    const h = createMemoryRepository();
    const id = await make(h, 'Damaged');
    const { token } = await writerFor(h, id);
    const corrupt = docText(id, 'Damaged').replace('"Damaged"', '"Tampered"');
    await h.projects.saveProject({ id, name: 'Damaged', updatedAt: 'x', text: corrupt });

    const opened = await h.repository.open(id);
    if (!opened.ok) throw new Error('open should report the damage, not fail');
    expect(opened.value.saved.status).toBe('unreadable');
    expect(opened.value.notes[0]).toContain('CHECKSUM_MISMATCH');
    expect(opened.value.notes[0]).toContain('nothing was overwritten');
    expect((await h.projects.loadProject(id))?.text).toBe(corrupt);

    const replaced = await h.repository.save(token, docText(id, 'Fixed'), 1);
    expect(replaced.ok).toBe(true);
    const copies = await h.repository.damagedCopies(id);
    if (!copies.ok) throw new Error('expected a list');
    expect(copies.value.map((c) => c.text)).toEqual([corrupt]);
  });

  it('refuses a save when the damaged copy cannot be kept, so the unreadable record is not lost', async () => {
    const h = createMemoryRepository();
    const id = await make(h, 'Protected');
    const { token } = await writerFor(h, id);
    const corrupt = '{"format":"sketch-studio.project","formatVersion":1,"document":{}}';
    await h.projects.saveProject({ id, name: 'Protected', updatedAt: 'x', text: corrupt });
    h.faulty.failWith = 'QUOTA_EXCEEDED';
    const refused = await h.repository.save(token, docText(id, 'New'), 1);
    // Round 5: the refusal is typed. The previous version could not be kept, so nothing was written.
    expect(!refused.ok && refused.error.code).toBe('HISTORY_UNAVAILABLE');
    expect((await h.projects.loadProject(id))?.text).toBe(corrupt);
  });

  it('keeps the saved revision and checksum in the project record itself, so one write covers both', async () => {
    const h = createMemoryRepository();
    const id = await make(h, 'Meta');
    const { token } = await writerFor(h, id);
    await h.repository.save(token, docText(id, 'Meta saved'), 7);
    const rec = await h.projects.loadProject(id);
    expect(rec).toMatchObject({ savedRevision: 7 });
    expect((rec as { savedChecksum?: string }).savedChecksum).toMatch(/^[0-9a-f]{64}$/);
    expect(rec).toMatchObject({ savedSessionId: token.sessionId });
  });

  it('a session-less caller cannot write: a token from another project or a revoked one is refused', async () => {
    const h = createMemoryRepository();
    const a = await make(h, 'A');
    const b = await make(h, 'B');
    const { token, session } = await writerFor(h, a);
    expect((await h.repository.rename(token, 'hijack-attempt')).ok).toBe(true);
    const wrong = await writerFor(h, b);
    expect(!(await h.repository.rename({ ...wrong.token } as typeof token, 'x')).ok).toBe(true);
    await session.close();
    const after = await h.repository.rename(token, 'after close');
    expect(!after.ok && after.error.code).toBe('READ_ONLY');
  });
});
