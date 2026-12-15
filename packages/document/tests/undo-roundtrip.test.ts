// Property test: random edit sequences, undone and redone, return exactly the states they passed through.
import { describe, expect, it } from 'vitest';
import { DocumentHistory } from '../src/store/history';
import { renameFeature, setSuppressed, setParameterExpr } from '../src/edit/commands';
import { sampleDocument } from '../src/testing/fixtures';
import type { ModelDocument } from '../src/schema/types';

function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomEdit(doc: ModelDocument, rand: () => number, step: number): { label: string; next: ModelDocument } {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const choice = Math.floor(rand() * 3);
  if (choice === 0) {
    const p = pick(doc.parameters);
    const v = 1 + Math.floor(rand() * 40);
    return { label: `param ${p.name}`, next: setParameterExpr(doc, p.id, `${v} mm`) };
  }
  if (choice === 1) {
    const f = pick(doc.features.filter((x) => x.kind !== 'unknown'));
    return { label: `rename ${f.id}`, next: renameFeature(doc, f.id, `Name ${step}`) };
  }
  const f = pick(doc.features.filter((x) => x.kind !== 'unknown'));
  return { label: `suppress ${f.id}`, next: setSuppressed(doc, f.id, !f.suppressed) };
}

describe('undo and redo round trips', () => {
  for (const seed of [1, 2, 3, 42, 20261214]) {
    it(`random edit sequences round-trip exactly (seed ${seed})`, () => {
      const rand = prng(seed);
      const h = new DocumentHistory<ModelDocument>(sampleDocument());
      const states: ModelDocument[] = [h.doc];
      for (let i = 0; i < 40; i++) {
        const edit = randomEdit(h.doc, rand, i);
        const pv = h.preview(edit.label, 'user', (d) => {
          Object.assign(d, edit.next);
        });
        if (!pv) continue;
        h.commit(pv);
        states.push(h.doc);
      }
      // Undo everything: each step lands on the state before it.
      for (let i = states.length - 1; i > 0; i--) {
        h.undo();
        expect(h.doc).toEqual(states[i - 1]);
      }
      expect(h.canUndo).toBe(false);
      // Redo everything: each step lands on the state after it.
      for (let i = 1; i < states.length; i++) {
        h.redo();
        expect(h.doc).toEqual(states[i]);
      }
      expect(h.canRedo).toBe(false);
    });
  }

  it('an undo after a new edit discards the redo branch', () => {
    const h = new DocumentHistory<ModelDocument>(sampleDocument());
    h.transact('a', 'user', (d) => {
      d.name = 'a';
    });
    h.undo();
    expect(h.canRedo).toBe(true);
    h.transact('b', 'user', (d) => {
      d.name = 'b';
    });
    expect(h.canRedo).toBe(false);
    expect(h.doc.name).toBe('b');
  });
});
