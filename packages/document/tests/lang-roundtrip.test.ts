// ADR-019: the program text is the model. Every step kind goes to text and comes back the same, and an edit made in the app
// changes only the statement it is about.
import { describe, expect, it } from 'vitest';
import { compileProgram } from '../src/lang/compile';
import { differences, printProgram, reconcile } from '../src/lang/reconcile';
import { sampleDocument } from '../src/testing/fixtures';
import type { ModelDocument } from '../src/schema/types';
import { allKindsDocument } from './p7-00-fixture';
import { p8Document } from './p8-00-fixture';

function roundTrip(doc: ModelDocument): { text: string; raw: string[] } {
  const text = printProgram(doc);
  const back = compileProgram(text, { id: doc.id });
  const d = differences(back, doc);
  expect({ features: [...d.features], params: [...d.params], other: d.other, text: d.other ? text : '' }).toEqual({ features: [], params: [], other: false, text: '' });
  expect(reconcile(text, doc)).toBe(text);
  return { text, raw: [...text.matchAll(/^(\S+)(?: ".*?")? = raw\(/gm)].map((m) => m[1]!) };
}

describe('history -> text -> history', () => {
  it.each([
    ['the sample part', sampleDocument],
    ['every kind of phase 7', allKindsDocument],
    ['every kind of phase 8', p8Document],
  ])('%s comes back the same', (_n, make) => {
    const r = roundTrip(make());
    expect(r.raw).toEqual([]);
  });
});
