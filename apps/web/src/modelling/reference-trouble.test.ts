import { describe, expect, it } from 'vitest';
import { referenceTrouble } from './feature-model';

describe('what the app says of an edge or face that a step cannot use', () => {
  it('tells one that is gone from one that is in pieces', () => {
    expect(referenceTrouble([{ state: 'lost' }])).toBe('1 selected edge or face is no longer found');
    expect(referenceTrouble([{ state: 'ambiguous' }])).toBe('1 selected edge or face is now in several pieces');
    expect(referenceTrouble([{ state: 'ambiguous' }, { state: 'ambiguous' }])).toBe('2 selected edges or faces are now in several pieces');
    expect(referenceTrouble([{ state: 'ambiguous' }, { state: 'lost' }])).toBe('1 selected edge or face is no longer found');
  });
});
