import { describe, expect, it } from 'vitest';
import { defaultCombineDraft, pickBody } from './combine-forms';

describe('combine draft', () => {
  it('the first body picked is the main body; later picks are tools; a tool picked again is taken back out', () => {
    let d = defaultCombineDraft('Combine 1', '', 'union');
    d = pickBody(d, 'a');
    expect(d.target).toBe('a');
    d = pickBody(d, 'b');
    expect(d.tools).toEqual(['b']);
    d = pickBody(d, 'a');
    expect(d.target).toBe('a');
    expect(d.tools).toEqual(['b']);
    d = pickBody(d, 'b');
    expect(d.tools).toEqual([]);
  });
});
