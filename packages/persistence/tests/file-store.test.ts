// P7-04: imported files in the persistence layer. Bytes are stored once by SHA-256; a project refers to them by hash;
// an exported file carries them (format version 2) only when the project has imports; a sweep removes a file only
// when nothing refers to it.

import { describe, expect, it } from 'vitest';
import { emptyDocument, sha256HexBytes, serializeProject, type ModelDocument } from '@cad/document';
import { createMemoryRepository } from '../src/testing';
import { readProjectText } from '../src/validate';
import { MAX_IMPORT_BYTES, MAX_PROJECT_BYTES } from '../src/limits';
import { writerFor } from './helpers';

const FILE = new TextEncoder().encode('solid cube\nendsolid cube\n'.repeat(40));

function withImport(doc: ModelDocument, sha256: string, bytes: number, fileName = 'part.stl'): ModelDocument {
  return {
    ...doc,
    features: [
      {
        id: 'imp',
        kind: 'import',
        name: fileName,
        suppressed: false,
        source: { fileName, format: 'stl', units: 'mm', sha256, bytes, storage: 'blob' },
      } as ModelDocument['features'][number],
    ],
  };
}

async function projectWithImport(h: ReturnType<typeof createMemoryRepository>, sha256: string, bytes: number, name = 'Part'): Promise<string> {
  const created = await h.repository.create(name, withImport(emptyDocument('x', name), sha256, bytes));
  if (!created.ok) throw new Error(`create failed: ${created.error.message}`);
  return created.value.id;
}

describe('file store: bytes are kept once, by hash', () => {
  it('stores a file once, reads the same bytes back, and reports a second store as already stored', async () => {
    const h = createMemoryRepository();
    const { token } = await writerFor(h, await projectWithImport(h, 'a'.repeat(64), 1));
    const first = await h.repository.storeFile(token, FILE);
    const second = await h.repository.storeFile(token, FILE);
    expect(first).toMatchObject({ ok: true, value: { sha256: sha256HexBytes(FILE), bytes: FILE.byteLength, stored: true } });
    expect(second).toMatchObject({ ok: true, value: { stored: false } });
    expect(await h.projects.listBlobs()).toEqual([{ sha256: sha256HexBytes(FILE), bytes: FILE.byteLength }]);
    const read = await h.repository.readFile(sha256HexBytes(FILE));
    expect(read.ok && Array.from(read.value)).toEqual(Array.from(FILE));
  });

  it('a file over the import limit is refused, not stored', async () => {
    const h = createMemoryRepository();
    const { token } = await writerFor(h, await projectWithImport(h, 'a'.repeat(64), 1));
    const big = new Uint8Array(MAX_IMPORT_BYTES + 1);
    const r = await h.repository.storeFile(token, big);
    expect(r).toMatchObject({ ok: false, error: { code: 'TOO_LARGE' } });
    expect(await h.projects.listBlobs()).toEqual([]);
  });

  it('reading a file that is not stored is NOT_FOUND, named in words', async () => {
    const h = createMemoryRepository();
    const r = await h.repository.readFile('f'.repeat(64));
    expect(r).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });
});

describe('export: a project without imports is the same file as before', () => {
  it('exports the stored text exactly, with no blobs section', async () => {
    const h = createMemoryRepository();
    const created = await h.repository.create('Plain', emptyDocument('p', 'Plain'));
    if (!created.ok) throw new Error('create failed');
    const stored = (await h.projects.loadProject(created.value.id))!.text;
    const exported = await h.repository.exportFile(created.value.id);
    expect(exported.ok && exported.value.text).toBe(stored);
    expect(JSON.parse(stored).formatVersion).toBe(3);
    expect(JSON.parse(stored)).not.toHaveProperty('blobs');
  });
});

describe('export and import: a project with imports carries its files', () => {
  it('exports one file with the file bytes, and imports them into a fresh repository', async () => {
    const source = createMemoryRepository();
    const sha = sha256HexBytes(FILE);
    const id = await projectWithImport(source, sha, FILE.byteLength, 'Bracket');
    const { token } = await writerFor(source, id);
    await source.repository.storeFile(token, FILE);

    const exported = await source.repository.exportFile(id);
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    const env = JSON.parse(exported.value.text);
    expect(env.formatVersion).toBe(3);
    expect(env.blobs.map((b: { sha256: string }) => b.sha256)).toEqual([sha]);

    const target = createMemoryRepository();
    const imported = await target.repository.importFile(exported.value.text);
    expect(imported.ok).toBe(true);
    expect((await target.projects.listBlobs())).toEqual([{ sha256: sha, bytes: FILE.byteLength }]);
    const back = await target.repository.readFile(sha);
    expect(back.ok && Array.from(back.value)).toEqual(Array.from(FILE));
  });

  it('refuses to export a project whose imported file is not in the store, and says which file', async () => {
    const h = createMemoryRepository();
    const id = await projectWithImport(h, 'c'.repeat(64), 10, 'Lost');
    const r = await h.repository.exportFile(id);
    expect(r).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(!r.ok && r.error.message).toMatch(/Import that file again/);
  });

  it('an exported file whose bytes do not match their hash is refused on import', async () => {
    const source = createMemoryRepository();
    const sha = sha256HexBytes(FILE);
    const id = await projectWithImport(source, sha, FILE.byteLength);
    const { token } = await writerFor(source, id);
    await source.repository.storeFile(token, FILE);
    const exported = await source.repository.exportFile(id);
    if (!exported.ok) throw new Error('export failed');
    const env = JSON.parse(exported.value.text);
    const other = new TextEncoder().encode('tampered');
    env.blobs[0].bytes = Buffer.from(other).toString('base64');
    const target = createMemoryRepository();
    const r = await target.repository.importFile(JSON.stringify(env));
    expect(r).toMatchObject({ ok: false, error: { code: 'CHECKSUM_MISMATCH' } });
    expect(await target.projects.listBlobs()).toEqual([]);
  });

  it('a file that leaves out a file the project imports is refused', async () => {
    const source = createMemoryRepository();
    const sha = sha256HexBytes(FILE);
    const id = await projectWithImport(source, sha, FILE.byteLength);
    const { token } = await writerFor(source, id);
    await source.repository.storeFile(token, FILE);
    const exported = await source.repository.exportFile(id);
    if (!exported.ok) throw new Error('export failed');
    const env = JSON.parse(exported.value.text);
    env.blobs = [];
    const r = readProjectText(JSON.stringify(env));
    expect(r).toMatchObject({ ok: false, error: { code: 'MALFORMED' } });
  });

  it('exports unsaved text with its imports, for a download of the open model', async () => {
    const h = createMemoryRepository();
    const sha = sha256HexBytes(FILE);
    const id = await projectWithImport(h, sha, FILE.byteLength);
    const { token } = await writerFor(h, id);
    await h.repository.storeFile(token, FILE);
    const unsaved = serializeProject(withImport(emptyDocument(id, 'Part'), sha, FILE.byteLength), '2026-01-05T00:00:00.000Z');
    const out = await h.repository.exportText(unsaved);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(JSON.parse(out.value).formatVersion).toBe(3);
    expect(JSON.parse(out.value).blobs).toHaveLength(1);
    const plain = serializeProject(emptyDocument(id, 'Plain'), '2026-01-05T00:00:00.000Z');
    expect((await h.repository.exportText(plain))).toEqual({ ok: true, value: plain });
  });

  it('a plain text over the project limit is refused as too large, before it is read', async () => {
    const r = readProjectText('x'.repeat(MAX_PROJECT_BYTES + 1));
    expect(r).toMatchObject({ ok: false, error: { code: 'TOO_LARGE' } });
  });
});

describe('sweep: a file is removed only when nothing refers to it', () => {
  it('removes a file when the last project that imports it is deleted', async () => {
    const h = createMemoryRepository();
    const sha = sha256HexBytes(FILE);
    const id = await projectWithImport(h, sha, FILE.byteLength);
    const { token } = await writerFor(h, id);
    await h.repository.storeFile(token, FILE);
    // The save releases the file from pending: the project now refers to it.
    const saved = await h.repository.save(token, serializeProject(withImport(emptyDocument(id, 'Part'), sha, FILE.byteLength), '2026-01-02T00:00:00.000Z'), 1);
    expect(saved.ok).toBe(true);
    expect(await h.projects.listBlobs()).toHaveLength(1);
    const del = await h.repository.delete(token);
    expect(del.ok).toBe(true);
    expect(await h.projects.listBlobs()).toEqual([]);
  });

  it('keeps a file that another project still imports', async () => {
    const h = createMemoryRepository();
    const sha = sha256HexBytes(FILE);
    const a = await projectWithImport(h, sha, FILE.byteLength, 'A');
    const b = await projectWithImport(h, sha, FILE.byteLength, 'B');
    const { token } = await writerFor(h, a);
    await h.repository.storeFile(token, FILE);
    await h.repository.save(token, serializeProject(withImport(emptyDocument(a, 'A'), sha, FILE.byteLength), '2026-01-02T00:00:00.000Z'), 1);
    const { token: tb } = await writerFor(h, b);
    await h.repository.save(tb, serializeProject(withImport(emptyDocument(b, 'B'), sha, FILE.byteLength), '2026-01-02T00:00:00.000Z'), 1);
    await h.repository.delete(token);
    expect(await h.projects.listBlobs()).toHaveLength(1);
  });

  it('keeps the shape of a part in the library of the user, also when no project refers to it', async () => {
    const sha = sha256HexBytes(FILE);
    let library: string[] = [sha];
    const h = createMemoryRepository({ keepFiles: () => library });
    for (const left of [1, 0]) {
      const id = await projectWithImport(h, sha, FILE.byteLength);
      const { token } = await writerFor(h, id);
      await h.repository.storeFile(token, FILE);
      expect((await h.repository.save(token, serializeProject(withImport(emptyDocument(id, 'Part'), sha, FILE.byteLength), '2026-01-02T00:00:00.000Z'), 1)).ok).toBe(true);
      expect((await h.repository.delete(token)).ok).toBe(true);
      expect(await h.projects.listBlobs()).toHaveLength(left);
      // Out of the library: the next sweep may take it.
      library = [];
    }
  });

  it('carries the shape of an own part in the file of a project', async () => {
    const h = createMemoryRepository();
    const sha = sha256HexBytes(FILE);
    const doc = emptyDocument('x', 'Shade');
    const lamp = { id: 'lamp', kind: 'standardPart', name: 'Lamp', suppressed: false, part: 'part', size: 'Lamp holder', file: { sha256: sha }, places: [[0, 0, 0].map(() => ({ expr: '0 mm' }))], facing: 'Z' } as unknown as ModelDocument['features'][number];
    const created = await h.repository.create('Shade', { ...doc, features: [lamp] });
    if (!created.ok) throw new Error(created.error.message);
    const { token } = await writerFor(h, created.value.id);
    await h.repository.storeFile(token, FILE);
    const exported = await h.repository.exportFile(created.value.id);
    expect(exported.ok && JSON.parse(exported.value.text).blobs.map((b: { sha256: string }) => b.sha256)).toEqual([sha]);
  });

  it('keeps a file stored by this session and not yet saved, even when a sweep runs', async () => {
    const h = createMemoryRepository();
    const id = await projectWithImport(h, 'd'.repeat(64), 1, 'Other');
    const other = await projectWithImport(h, 'e'.repeat(64), 1, 'Gone');
    const { token } = await writerFor(h, id);
    await h.repository.storeFile(token, FILE);
    const { token: tg } = await writerFor(h, other);
    expect((await h.repository.delete(tg)).ok).toBe(true);
    expect(await h.projects.listBlobs()).toEqual([{ sha256: sha256HexBytes(FILE), bytes: FILE.byteLength }]);
  });
});

describe('the document type of the test projects', () => {
  it('a project with an import reads back with its import feature', async () => {
    const h = createMemoryRepository();
    const id = await projectWithImport(h, 'a'.repeat(64), 1);
    const opened = await h.repository.open(id);
    expect(opened.ok && opened.value.saved.status === 'ok' && opened.value.saved.project.document.features.map((f) => f.kind)).toEqual(['import']);
  });
});
