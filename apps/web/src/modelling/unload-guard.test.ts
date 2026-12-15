import { describe, expect, it } from 'vitest';
import { installUnloadGuard, type UnloadEvent, type UnloadTarget } from './unload-guard';

function fakeTarget() {
  const listeners: ((e: UnloadEvent) => void)[] = [];
  const target: UnloadTarget = {
    addEventListener: (_t, l) => listeners.push(l),
    removeEventListener: (_t, l) => listeners.splice(listeners.indexOf(l), 1),
  };
  const fire = () => {
    const event = { returnValue: undefined as unknown, prevented: false, preventDefault() { this.prevented = true; } };
    for (const l of [...listeners]) l(event as unknown as UnloadEvent);
    return event;
  };
  return { target, fire, count: () => listeners.length };
}

describe('unload guard', () => {
  it('asks before leaving while the part has features', () => {
    const { target, fire } = fakeTarget();
    installUnloadGuard(target, () => true);
    const e = fire() as unknown as { prevented: boolean; returnValue: unknown };
    expect(e.prevented).toBe(true);
    expect(e.returnValue).toBe('');
  });

  it('does not ask for an empty part', () => {
    const { target, fire } = fakeTarget();
    installUnloadGuard(target, () => false);
    const e = fire() as unknown as { prevented: boolean };
    expect(e.prevented).toBe(false);
  });

  it('the returned function removes the listener', () => {
    const { target, count } = fakeTarget();
    const remove = installUnloadGuard(target, () => true);
    expect(count()).toBe(1);
    remove();
    expect(count()).toBe(0);
  });
});
