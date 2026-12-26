// Leaving a step out and taking it in again must give back the program as it was written, letter for letter. So nothing else that the
// program says (joints, colours, checks) may be lost on the way.
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compileProgram, reconcile } from '@cad/language';
import type { ModelDocument } from '@cad/language';
import { moveFeature } from '../src/edit/commands';

const folder = new URL('../../engine/examples/', import.meta.url);
const off = (doc: ModelDocument, id: string): ModelDocument => ({ ...doc, features: doc.features.map((f) => (f.id === id ? { ...f, suppressed: true } : f)) });

describe('a step switched off and on again', () => {
  it.each(readdirSync(folder).filter((f) => f.endsWith('.cad')))('%s', (file) => {
    const source = readFileSync(new URL(file, folder), 'utf8');
    const { document } = compileProgram(source);
    // Every kind of step once: the long examples have many alike.
    const kinds = new Map(document.features.map((f) => [f.kind === 'standardPart' ? f.part : f.kind, f.id]));
    for (const id of kinds.values()) {
      const without = reconcile(source, off(document, id));
      expect(without, id).toContain('suppressed: true');
      expect(without, id).not.toContain('raw(');
      expect(reconcile(without, document), id).toBe(source);
    }
    // The longest example has over 30 kinds of step, each written twice.
  }, 60_000);

  it('empty lines and comments stay as they were written, also far from the change', () => {
    const source = `# a first line

model("M")

# one block

# and another


s = sketch(on: XY) { r = rect(center: (0, 0), size: (20, 20)) }
b = extrude(s, distance: 5 mm)


# the end
c = chamfer(edges(b.top), distance: 1 mm)
`;
    const { document } = compileProgram(source);
    const without = reconcile(source, off(document, 'b'));
    expect(without).toBe(source.replace('distance: 5 mm)', 'distance: 5 mm, suppressed: true)'));
    expect(reconcile(without, document)).toBe(source);
  });

  it('a param beside its step stays there, and goes up only when an earlier step needs it', () => {
    const source = `model("M")
param a = 10 mm
s = sketch(on: XY) { r = rect(center: (0, 0), size: (a, a)) }
b = extrude(s, distance: a)
# for the lid
param t = 2 mm
l = extrude(s, distance: t)
`;
    const { document } = compileProgram(source);
    const without = reconcile(source, off(document, 'b'));
    expect(without).toBe(source.replace('distance: a)', 'distance: a, suppressed: true)'));
    const uses = JSON.parse(JSON.stringify(document)) as ModelDocument;
    const b = uses.features.find((f) => f.id === 'b');
    if (b?.kind !== 'extrude' || b.extent.kind !== 'blind') throw new Error('b is an extrude over a distance');
    Object.assign(b.extent.distance, { expr: 't' });
    const text = reconcile(source, uses);
    expect(text).toContain('distance: t');
    expect(text.indexOf('param t')).toBeLessThan(text.indexOf('b = extrude'));
    expect(compileProgram(text).ok).toBe(true);
  });

  it('a step that is moved down takes the lines about it along', () => {
    const source = `model("M")
s = sketch(on: XY) { r = rect(center: (0, 0), size: (20, 20)) }
b = extrude(s, distance: 5 mm)
screws = screw("M3", length: 8 mm, at: (0, 0, 5))
screws_fit = attach(screws, to: b)
nuts = nut("M3", at: (0, 0, 0))
nuts_fit = attach(nuts, to: b)
`;
    const { document } = compileProgram(source);
    const text = reconcile(source, moveFeature(document, 'screws', 3));
    expect(compileProgram(text).ok).toBe(true);
    const lines = text.split('\n').filter((l) => l !== '');
    expect([...lines].sort()).toEqual(source.split('\n').filter((l) => l !== '').sort());
    expect(lines.findIndex((l) => l.startsWith('screws_fit'))).toBe(lines.findIndex((l) => l.startsWith('screws =')) + 1);
    // And back up again.
    expect(reconcile(text, document).split('\n').filter((l) => l !== '').sort()).toEqual([...lines].sort());
  });
});
