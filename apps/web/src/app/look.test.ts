import { describe, expect, it } from 'vitest';
import { chooseLook, DEFAULT_LOOK } from './look';

describe('chooseLook', () => {
  it('is the default look with nothing asked for or saved', () => {
    expect(DEFAULT_LOOK).toBe('workshop');
    expect(chooseLook('', null)).toBe('workshop');
  });
  it('takes the look in the address over the saved one, and the default goes back', () => {
    expect(chooseLook('?look=float', 'graphite')).toBe('float');
    expect(chooseLook('?look=workshop', 'graphite')).toBe('workshop');
    expect(chooseLook('?look=standard', null)).toBe('standard');
  });
  it('ignores a look it does not know, in the address or saved', () => {
    expect(chooseLook('?look=neon', 'graphite')).toBe('graphite');
    expect(chooseLook('', 'neon')).toBe('workshop');
  });
});
