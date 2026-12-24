import { expect, it } from 'vitest';
import { foldSteps, stepResult } from './steps';

it('look-ups in a row are one line that names them', () => {
  const step = (id: string, detail: string) => ({ id, label: 'Looked up the language', state: 'ok' as const, detail });
  const fold = foldSteps([step('1', 'loft'), step('2', 'sweep, loft'), { id: '3', label: 'Wrote the part', state: 'problem', detail: '2 errors to correct' }, { id: '4', label: 'Wrote the part', state: 'ok' }]);
  expect(fold.map((s) => [s.label, s.times, s.detail])).toEqual([['Looked up the language', 2, 'loft, sweep'], ['Wrote the part', 1, '2 errors to correct'], ['Wrote the part', 1, undefined]]);
  expect(stepResult({ ok: true, content: [] }, { name: 'language_reference', input: { name: 'loft' } }).detail).toBe('loft');
});
