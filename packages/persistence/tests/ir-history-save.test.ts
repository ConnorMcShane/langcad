import { describe, expect, it } from 'vitest';
import { parseProject, serializeProject } from '@cad/document';
import { irHistoryAfterSave } from '../src/repository';
import { createMemoryRepository } from '../src/testing';
import { docText, writerFor } from './helpers';

describe('IR history across saves', () => {
  it('a save that changes the model keeps the IR it replaces, newest first, in the saved file', async () => {
    const h = createMemoryRepository();
    const created = await h.repository.create('Part');
    if (!created.ok) throw new Error('setup failed');
    const id = created.value.id;
    const { token } = await writerFor(h, id);
    const document = parseProject(docText(id, 'Part')).document;
    const save = (revision: number, ir: string) => h.repository.save(token, serializeProject(document, `2026-01-0${revision}T00:00:00.000Z`, ir), revision);

    expect((await save(1, 'ir-one')).ok).toBe(true);
    expect((await save(2, 'ir-two')).ok).toBe(true);
    expect((await save(3, 'ir-three')).ok).toBe(true);
    const stored = parseProject((await h.projects.loadProject(id))!.text);
    expect(stored.geometryIr).toBe('ir-three');
    expect(stored.irHistory).toEqual(['ir-two', 'ir-one']);
  });

  it('a save with the same IR adds nothing to the history', async () => {
    const h = createMemoryRepository();
    const created = await h.repository.create('Part');
    if (!created.ok) throw new Error('setup failed');
    const id = created.value.id;
    const { token } = await writerFor(h, id);
    const document = parseProject(docText(id, 'Part')).document;
    await h.repository.save(token, serializeProject(document, '2026-01-01T00:00:00.000Z', 'same'), 1);
    await h.repository.save(token, serializeProject(document, '2026-01-02T00:00:00.000Z', 'same'), 2);
    expect(parseProject((await h.projects.loadProject(id))!.text).irHistory).toBeUndefined();
  });

  it('after a model change, the replaced IR joins the history; an unchanged model adds nothing', () => {
    expect(irHistoryAfterSave({ geometryIr: 'a', irHistory: ['z'] }, 'b')).toEqual(['a', 'z']);
    expect(irHistoryAfterSave({ geometryIr: 'a', irHistory: ['z'] }, 'a')).toEqual(['z']);
    expect(irHistoryAfterSave({ irHistory: ['z'] }, undefined)).toEqual(['z']);
    expect(irHistoryAfterSave({}, 'b')).toEqual([]);
  });
});
