// The project file may carry the model as IR text (ADR-016, first slice). The document layer keeps that text as it is:
// absent when not given, so an out-of-scope model saves exactly as before, and present and unchanged after a round trip.
import { describe, expect, it } from 'vitest';
import { parseProject, serializeProject } from '../src/persistence/envelope';
import { sampleDocument } from '../src/testing/fixtures';

describe('project file: the optional geometry IR section', () => {
  it('leaves the file without a geometryIr key when no IR is given', () => {
    const text = serializeProject(sampleDocument(), '2026-12-21T10:00:00.000Z');
    expect(JSON.parse(text)).not.toHaveProperty('geometryIr');
    expect(parseProject(text).geometryIr).toBeUndefined();
  });

  it('keeps the IR text exactly through a save and a load', () => {
    const ir = '{"format":"cad-geometry-ir","languageVersion":1,"nodes":[]}';
    const text = serializeProject(sampleDocument(), '2026-12-21T10:00:00.000Z', ir);
    const parsed = parseProject(text);
    expect(parsed.geometryIr).toBe(ir);
    expect(parsed.document).toEqual(parseProject(serializeProject(sampleDocument(), '2026-12-21T10:00:00.000Z')).document);
  });

  it('ignores an IR section that is not text', () => {
    const text = JSON.stringify({ ...JSON.parse(serializeProject(sampleDocument(), '2026-12-21T10:00:00.000Z')), geometryIr: 42 });
    expect(parseProject(text).geometryIr).toBeUndefined();
  });

  it('is not part of the document checksum, so the document still verifies when the IR is read', () => {
    const ir = '{"nodes":[]}';
    expect(() => parseProject(serializeProject(sampleDocument(), '2026-12-21T10:00:00.000Z', ir))).not.toThrow();
  });
});
