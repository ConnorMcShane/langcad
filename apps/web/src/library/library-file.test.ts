import { sha256HexBytes, type OwnPart } from '@cad/document';
import { describe, expect, it } from 'vitest';
import { newParts, readLibrary, writeLibrary } from './library-file';

const step = new TextEncoder().encode('ISO-10303-21; one');
const other = new TextEncoder().encode('ISO-10303-21; two');
const files = new Map([step, other].map((b) => [sha256HexBytes(b), b]));
const lamp: OwnPart = {
  id: 'a', label: 'Lamp holder', words: 'bulb', sits: 'behind', note: 'measured', file: { sha256: sha256HexBytes(step) }, solids: [{ from: -5, to: 20, box: [50, 50], at: [0, 0] }],
  openings: [{ round: 28.5, at: [0, 0] }], screws: { size: 'M4', at: [[20, 0], [-20, 0]] },
};
const write = async (...parts: OwnPart[]): Promise<string> => (await writeLibrary(parts, async (sha) => files.get(sha))).text;
/** The file with something changed in its first part. */
const changed = async (change: object): Promise<string> => { const f = JSON.parse(await write(lamp)); Object.assign(f.parts[0], change); return JSON.stringify(f); };

describe('the own library as a file', () => {
  it('comes back as it was, with its shapes', async () => {
    const { parts, broken } = readLibrary(await write(lamp));
    expect(broken).toBe(0);
    expect(parts[0]!.part).toEqual({ ...lamp, id: parts[0]!.part.id });
    expect(parts[0]!.shape).toEqual(step);
  });
  it('names the parts whose shape is gone', async () => {
    const { text, missing } = await writeLibrary([lamp, { ...lamp, label: 'Old', file: { sha256: '0'.repeat(64) } }], async (sha) => files.get(sha));
    expect(missing).toEqual(['Old']);
    expect(readLibrary(text).parts).toHaveLength(1);
  });
  it('refuses another file, in words', () => {
    for (const text of ['no', '[]', 'null', '{"format":"other"}']) expect(() => readLibrary(text)).toThrow('not a file of library parts');
    expect(() => readLibrary('{"format":"langcad-parts","version":2,"parts":[]}')).toThrow('newer version');
  });
  it('leaves out a part that is not right, and one whose shape was changed', async () => {
    for (const bad of [{ step: 'ISO-10303-21; changed' }, { solids: [] }, { solids: [{ from: 'x' }] }, { sits: 'under' }, { label: '  ' }, { openings: [{ round: -1 }] }, { file: null }]) {
      expect(readLibrary(await changed(bad)), JSON.stringify(bad)).toEqual({ parts: [], broken: 1 });
    }
  });
  it('lets nothing out of a name into the program, and keeps no field it does not know', async () => {
    const [p] = readLibrary(await changed({ label: 'a")\nboom("', source: 'https://example.com', words: 'x'.repeat(1000) })).parts;
    expect(p!.part.label).toBe('a ) boom(');
    expect(p!.part).not.toHaveProperty('source');
    expect(p!.part).not.toHaveProperty('step');
    expect(p!.part.words).toHaveLength(300);
  });
  it('adds only what is new, and never replaces a part of the same name', async () => {
    const two = { ...lamp, file: { sha256: sha256HexBytes(other) } };
    const loaded = readLibrary(await write(lamp, two, { ...lamp, label: 'raspberry-pi-5' })).parts;
    expect(newParts([lamp], loaded).map((l) => l.part.label)).toEqual(['Lamp holder (2)', 'raspberry-pi-5 (2)']);
    expect(newParts([], loaded).map((l) => l.part.label)).toEqual(['Lamp holder', 'Lamp holder (2)', 'raspberry-pi-5 (2)']);
  });
});
