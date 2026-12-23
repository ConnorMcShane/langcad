import { describe, expect, it } from 'vitest';
import { PROJECT_FORMAT, serializeProject, type ModelDocument } from '@cad/document';
import { readProjectText } from '../src/validate';
import { emptyDocument } from '../src/repository';

const doc: ModelDocument = emptyDocument('d1', 'Bracket');

describe('readProjectText', () => {
  it('accepts an envelope and returns the document with its checksum', () => {
    const r = readProjectText(serializeProject(doc, '2026-01-01T00:00:00.000Z'));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.document.name).toBe('Bracket');
      expect(r.value.savedAt).toBe('2026-01-01T00:00:00.000Z');
      expect(r.value.checksum).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('accepts a bare document from before the envelope existed', () => {
    const r = readProjectText(JSON.stringify(doc));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.savedAt).toBeUndefined();
  });

  it('refuses text over the size limit before parsing it', () => {
    const r = readProjectText(serializeProject(doc, 'x'), 50);
    expect(!r.ok && r.error.code).toBe('TOO_LARGE');
  });

  it('refuses text that is not JSON, and JSON that is not a project', () => {
    const notJson = readProjectText('{not json');
    expect(!notJson.ok && notJson.error.code).toBe('MALFORMED');
    const array = readProjectText('[1,2,3]');
    expect(!array.ok && array.error.code).toBe('MALFORMED');
    const scalar = readProjectText('42');
    expect(!scalar.ok && scalar.error.code).toBe('MALFORMED');
  });

  it('refuses an envelope from a newer format version, without reading the document', () => {
    const env = JSON.parse(serializeProject(doc, 'x'));
    env.formatVersion = 99;
    const r = readProjectText(JSON.stringify(env));
    expect(!r.ok && r.error.code).toBe('NEWER_FORMAT');
  });

  it('refuses a document from a newer schema version', () => {
    const r = readProjectText(JSON.stringify({ ...doc, schemaVersion: 99 }));
    expect(!r.ok && r.error.code).toBe('NEWER_FORMAT');
    const env = JSON.parse(serializeProject(doc, 'x'));
    env.schemaVersion = 99;
    const r2 = readProjectText(JSON.stringify(env));
    expect(!r2.ok && r2.error.code).toBe('NEWER_FORMAT');
  });

  it('reports an edited envelope as a checksum mismatch', () => {
    const env = JSON.parse(serializeProject(doc, 'x'));
    env.source = env.source.replace('model(', 'model( ');
    const r = readProjectText(JSON.stringify(env));
    expect(!r.ok && r.error.code).toBe('CHECKSUM_MISMATCH');
  });

  it('refuses a document with a duplicate feature id', () => {
    const feature = { id: 'f1', name: 'a', suppressed: false, kind: 'sketch', sketchId: 's', plane: { kind: 'origin', plane: 'XY' }, entities: [], constraints: [] };
    const r = readProjectText(JSON.stringify({ ...doc, features: [feature, feature] }));
    expect(!r.ok && r.error.code).toBe('MALFORMED');
  });

  it('never throws on arbitrary input', () => {
    for (const text of ['', 'null', '{"format":"sketch-studio.project"}', '{"format":"sketch-studio.project","formatVersion":1}']) {
      const r = readProjectText(text);
      expect(r.ok).toBe(false);
    }
    expect(PROJECT_FORMAT).toBe('sketch-studio.project');
  });
});
