// Tool search: the entries come from the toolbars' own lists, and a query finds tools by name and everyday words.
import { describe, expect, it } from 'vitest';
import { TOOL_CATALOG } from '../../sketch/tools/catalog';
import { partTools, type PartToolState } from '../part-tools';
import { partEntries, partReason, searchTools, sketchEntries, wordsOf, type SearchEntry } from './search-model';
import { isToolSearchKey } from './shortcut';

const READY: PartToolState = { canUndo: true, canRedo: true, busy: false, locked: false, measuring: false };
const part = (state: PartToolState = READY) => partEntries(partTools(), state);
const names = (entries: readonly SearchEntry[]) => entries.map((e) => e.label);

describe('tool search: part mode', () => {
  it('lists every tool of the part toolbar, a split tool once per method', () => {
    const tools = partTools();
    const expected = tools.reduce((n, t) => n + (t.methods ? t.methods.length : 1), 0);
    const entries = part();
    expect(entries).toHaveLength(expected);
    expect(new Set(entries.map((e) => e.id)).size).toBe(expected);
    expect(names(entries)).toContain('Subtract');
    expect(names(entries)).toContain('Linear pattern');
  });

  it('"cut" finds Extrude, Combine (its Subtract method) and Split (a cut in two), and not Join or Intersect', () => {
    expect(names(searchTools(part(), 'cut'))).toEqual(['Extrude', 'Subtract', 'Split']);
  });

  it('"split" and "half" find Split, which is a method of Combine', () => {
    expect(names(searchTools(part(), 'split'))).toEqual(['Split']);
    expect(names(searchTools(part(), 'half'))).toEqual(['Split']);
  });

  it('"round" finds Fillet, and "ruler" finds Measure', () => {
    expect(names(searchTools(part(), 'round'))[0]).toBe('Fillet');
    expect(names(searchTools(part(), 'ruler'))).toEqual(['Measure']);
  });

  it('a name finds its tool by its start, and words are matched by their start', () => {
    expect(names(searchTools(part(), 'extr'))).toEqual(['Extrude']);
    expect(names(searchTools(part(), 'pat'))).toEqual(['Linear pattern', 'Circular pattern']);
  });

  it('every word typed must match: "cut zzz" finds nothing, and an unknown word finds nothing', () => {
    expect(searchTools(part(), 'cut zzz')).toEqual([]);
    expect(searchTools(part(), 'qwertyuiop')).toEqual([]);
  });

  it('an empty query keeps every tool in toolbar order', () => {
    expect(searchTools(part(), '   ').map((e) => e.id)).toEqual(part().map((e) => e.id));
  });

  it('a name ranks above a place, and a place above an everyday word', () => {
    // "combine" is the group's name for Subtract (its context) and a name for the tool; "subtract" is a name.
    const found = searchTools(part(), 'combine');
    // Split is a method of the Combine group too, so the group's name finds it with the other three.
    expect(found.map((e) => e.label)).toEqual(['Join', 'Subtract', 'Intersect', 'Split']);
    expect(names(searchTools(part(), 'array'))).toEqual(['Linear pattern', 'Circular pattern']);
  });

  it('a tool that cannot be used now carries its reason, and a usable one carries none', () => {
    const busy = part({ ...READY, busy: true });
    const extrude = busy.find((e) => e.id === 'part:extrude');
    expect(extrude?.reason).toBe('The model is building. Wait for it to finish.');
    const locked = part({ ...READY, locked: true });
    expect(locked.find((e) => e.id === 'part:extrude')?.reason).toBe('A feature dialog or a preview is open. Finish or cancel it first.');
    expect(part().find((e) => e.id === 'part:extrude')?.reason).toBeNull();
  });

  it('undo and redo say why they are off', () => {
    const none = part({ ...READY, canUndo: false, canRedo: false });
    expect(none.find((e) => e.id === 'part:undo')?.reason).toBe('Nothing to undo.');
    expect(none.find((e) => e.id === 'part:redo')?.reason).toBe('Nothing to redo.');
  });

  it('the reason of a tool is the reason the toolbar gives for the same state', () => {
    const state = { ...READY, locked: true };
    for (const tool of partTools()) {
      expect(partReason(tool, state) !== null).toBe(tool.disabled(state));
    }
  });
});

describe('tool search: sketch mode', () => {
  const sketch = (finishing = false) => sketchEntries({ finishing }, () => undefined);

  it('lists every method of the sketch catalogue, in the catalogue order', () => {
    const entries = sketch();
    expect(entries.map((e) => e.id)).toEqual(TOOL_CATALOG.map((t) => `sketch:${t.kind}`));
  });

  it('finds sketch tools by everyday words: "box" finds the rectangles, "bevel" finds Chamfer', () => {
    expect(names(searchTools(sketch(), 'box'))).toEqual(['Corner rectangle', 'Centre rectangle']);
    expect(names(searchTools(sketch(), 'bevel'))).toEqual(['Chamfer']);
  });

  it('a sketch being finished says why none of its tools can start', () => {
    expect(sketch(true).every((e) => e.reason !== null)).toBe(true);
    expect(sketch(false).every((e) => e.reason === null)).toBe(true);
  });
});

describe('tool search: words and the Alt+C key', () => {
  it('splits text into lower-case words', () => {
    expect(wordsOf('Circle, centre point')).toEqual(['circle', 'centre', 'point']);
    expect(wordsOf('  ')).toEqual([]);
  });

  it('Alt+C is matched by its physical key, so Option+C on a Mac (which types ç) also opens the search', () => {
    expect(isToolSearchKey({ code: 'KeyC', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false })).toBe(true);
    expect(isToolSearchKey({ code: 'KeyC', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false })).toBe(true);
  });

  it('other chords are not the search key', () => {
    const base = { code: 'KeyC', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false };
    expect(isToolSearchKey({ ...base, altKey: false })).toBe(false);
    expect(isToolSearchKey({ ...base, ctrlKey: true })).toBe(false);
    expect(isToolSearchKey({ ...base, metaKey: true })).toBe(false);
    expect(isToolSearchKey({ ...base, shiftKey: true })).toBe(false);
    expect(isToolSearchKey({ ...base, code: 'KeyV' })).toBe(false);
  });
});
