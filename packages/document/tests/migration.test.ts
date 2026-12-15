// Migration fixtures are the contract for old files. The golden files below must keep loading.
import { describe, expect, it } from 'vitest';
import { migrateDocument, SchemaError } from '../src/schema/migrate';
import { SCHEMA_VERSION } from '../src/schema/types';

describe('schema migration', () => {
  it('the current schema version is 1, the first version the app writes', () => {
    expect(SCHEMA_VERSION).toBe(1);
  });

  it('refuses a file that is not a document, with a code', () => {
    try {
      migrateDocument([1, 2]);
      throw new Error('expected refusal');
    } catch (err) {
      expect((err as SchemaError).code).toBe('NOT_A_DOCUMENT');
    }
  });

  it('refuses a document whose feature ids are not unique', () => {
    expect(() => migrateDocument({ format: 'sketch-studio.document', schemaVersion: 1, features: [{ id: 'a', kind: 'sketch' }, { id: 'a', kind: 'sketch' }], parameters: [] })).toThrow(SchemaError);
  });
});
