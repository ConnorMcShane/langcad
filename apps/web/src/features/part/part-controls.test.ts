import { describe, expect, it } from 'vitest';
import { emptyDocument, blockWithHolePart } from '@cad/document';
import { statusText } from './PartControls';

const base = { busy: false, bodies: {}, kernelRestarts: 0 };

describe('statusText', () => {
  it('says the part is empty, and what to do', () => {
    expect(statusText({ ...base, status: 'empty', error: null, document: emptyDocument() })).toContain('Load the sample part');
  });

  it('a failure shows the message and the likely cause, and says the last valid model is still shown', () => {
    const text = statusText({
      ...base,
      status: 'failed',
      error: { source: 'feature', code: 'FAILED_OPERATION', message: 'Fillet: fillet: operation failed', likelyCause: 'The radius is larger than the adjacent faces allow.' },
      document: blockWithHolePart(emptyDocument()),
    });
    expect(text).toContain('Fillet: fillet: operation failed');
    expect(text).toContain('Likely cause: The radius is larger than the adjacent faces allow.');
    expect(text).toContain('The last valid model is still shown.');
  });

  it('a refused input is not shown as a failed feature', () => {
    const text = statusText({
      ...base,
      status: 'ok',
      error: { source: 'input', code: 'INVALID_LENGTH', message: 'nope' },
      document: blockWithHolePart(emptyDocument()),
    });
    expect(text).not.toContain('nope');
  });

  it('a sketch in the part is said to be solved from its constraints, and never as checked against stored geometry', () => {
    const text = statusText({ ...base, status: 'ok', error: null, bodies: { f1: {} as never }, document: blockWithHolePart(emptyDocument()) });
    expect(text).toContain('Sketches are solved from their constraints');
    expect(text).not.toContain('stored geometry');
    expect(text).not.toContain('no sketch solver');
  });

  it('a part with no sketch makes no sketch claim', () => {
    const doc = { ...blockWithHolePart(emptyDocument()), features: blockWithHolePart(emptyDocument()).features.filter((f) => f.kind !== 'sketch') };
    const text = statusText({ ...base, status: 'ok', error: null, document: doc });
    expect(text).not.toContain('sketch');
  });

  it('kernel restarts are counted in words', () => {
    const text = statusText({ ...base, status: 'ok', error: null, kernelRestarts: 2, document: blockWithHolePart(emptyDocument()) });
    expect(text).toContain('restarted 2 times');
  });
});
