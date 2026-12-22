import { describe, expect, it } from 'vitest';
import { IR_HISTORY_LIMIT, parseProject, serializeProject, withIrHistory } from '../src/index';
import { sampleDocument } from '../src/testing/fixtures';

describe('IR history in the project file', () => {
  it('is kept newest first, capped, and read back by parseProject', () => {
    const doc = sampleDocument();
    const text = serializeProject(doc, '2026-01-01T00:00:00.000Z', 'ir-now');
    const history = Array.from({ length: IR_HISTORY_LIMIT + 5 }, (_, i) => `ir-${i}`);
    const withHistory = withIrHistory(text, history);
    const parsed = parseProject(withHistory);
    expect(parsed.irHistory).toHaveLength(IR_HISTORY_LIMIT);
    expect(parsed.irHistory?.[0]).toBe('ir-0');
    expect(parsed.geometryIr).toBe('ir-now');
    expect(parseProject(withHistory).document).toEqual(parseProject(text).document);
  });

  it('an empty history removes the key; the document and its checksum are unchanged', () => {
    const text = serializeProject(sampleDocument(), '2026-01-01T00:00:00.000Z', 'ir-now');
    const withHistory = withIrHistory(text, ['ir-old']);
    expect(withIrHistory(withHistory, []).includes('irHistory')).toBe(false);
    expect(JSON.parse(withHistory).checksum).toBe(JSON.parse(text).checksum);
  });

  it('a file without history reads as no history', () => {
    const text = serializeProject(sampleDocument(), '2026-01-01T00:00:00.000Z', 'ir-now');
    expect(parseProject(text).irHistory).toBeUndefined();
  });
});
