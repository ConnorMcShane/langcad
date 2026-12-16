import { describe, expect, it } from 'vitest';
import { autoDismissMs, PLAIN_NOTICE_MS } from './notice-timing';

describe('autoDismissMs', () => {
  it('a plain confirmation goes away by itself', () => {
    expect(autoDismissMs({ tone: 'info', actions: [] })).toBe(PLAIN_NOTICE_MS);
  });
  it('a warning stays until it is closed', () => {
    expect(autoDismissMs({ tone: 'warn', actions: [] })).toBeNull();
  });
  it('an error stays until it is closed', () => {
    expect(autoDismissMs({ tone: 'error', actions: [] })).toBeNull();
  });
  it('a notice with an action stays until it is closed, whatever its tone', () => {
    expect(autoDismissMs({ tone: 'info', actions: ['open'] })).toBeNull();
  });
});
