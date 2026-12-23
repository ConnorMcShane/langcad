import { describe, expect, it } from 'vitest';
import { chooseLook } from './look';

describe('chooseLook', () => {
  it('is the standard look with nothing asked for or saved', () => {
    expect(chooseLook('', null)).toBe('standard');
  });
  it('takes the look in the address over the saved one, and standard goes back', () => {
    expect(chooseLook('?look=float', 'graphite')).toBe('float');
    expect(chooseLook('?look=standard', 'graphite')).toBe('standard');
  });
  it('ignores a look it does not know, in the address or saved', () => {
    expect(chooseLook('?look=neon', 'graphite')).toBe('graphite');
    expect(chooseLook('', 'neon')).toBe('standard');
  });
});
