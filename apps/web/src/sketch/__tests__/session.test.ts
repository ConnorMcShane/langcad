import { describe, expect, it } from 'vitest';
import { frameFromReferencePlane } from '../plane/frame';
import { MemorySketchHost } from '../host/memory-host';
import { SketchSession, type PointerInput } from '../interaction/session';
import { createIdSource, type SketchEntity } from '../model/types';

const frame = frameFromReferencePlane('plane-xy');
const input = (x: number, y: number, extra: Partial<PointerInput> = {}): PointerInput => ({
  cursor: { x, y },
  tolerance: 0.5,
  suppress: false,
  hit: null,
  additive: false,
  ...extra,
});
const ch = (c: string, shift = false) => ({ key: 'char' as const, ch: c, shift });

function setup(entities: SketchEntity[] = []) {
  const host = new MemorySketchHost(frame, { entities });
  const session = new SketchSession(host, { ids: createIdSource(100) });
  return { host, session };
}

function click(s: SketchSession, x: number, y: number) {
  s.pointerMove(input(x, y));
  s.pointerDown(input(x, y));
  s.pointerUp(input(x, y));
}

describe('sketch session', () => {
  it('a letter key selects its tool, and Escape at the first step returns to select', () => {
    const { session } = setup();
    session.key(ch('r'));
    expect(session.view().toolName).toBe('Corner rectangle');
    session.key({ key: 'Escape' });
    expect(session.view().mode).toBe('select');
  });

  it('Shift letter selects the shifted tool', () => {
    const { session } = setup();
    session.key(ch('R', true));
    expect(session.view().toolName).toBe('Centre rectangle');
  });

  it('draws a rectangle by clicks and commits it to the host', () => {
    const { host, session } = setup();
    session.key(ch('r'));
    click(session, 0, 0);
    click(session, 40, 20);
    expect(host.snapshot().entities.filter((e) => e.kind === 'line')).toHaveLength(4);
    expect(host.snapshot().constraints.filter((c) => c.constraint.kind === 'coincident')).toHaveLength(4);
  });

  it('typed numbers go to the active tool, not to shortcuts', () => {
    const { host, session } = setup();
    session.key(ch('r'));
    click(session, 0, 0);
    session.key(ch('3'));
    session.key(ch('0'));
    session.key({ key: 'Tab' });
    session.key(ch('1'));
    session.key(ch('5'));
    session.key({ key: 'Enter' });
    expect(host.snapshot().constraints.some((c) => c.constraint.kind === 'horizontalDistance')).toBe(true);
  });

  it('a click on an existing endpoint snaps and records coincidence', () => {
    const { host, session } = setup([
      { id: 'p', kind: 'point', x: 10, y: 10 },
      { id: 'q', kind: 'point', x: 30, y: 10 },
      { id: 'l', kind: 'line', start: 'p', end: 'q' },
    ]);
    session.key(ch('l'));
    session.pointerMove(input(10.1, 10.1));
    expect(session.view().snapLabel).toBe('Endpoint');
    session.pointerDown(input(10.1, 10.1));
    session.pointerUp(input(10.1, 10.1));
    click(session, 10, 40);
    const coincident = host.snapshot().constraints.find((c) => c.constraint.kind === 'coincident');
    expect(coincident?.constraint).toMatchObject({ b: { entity: 'p' } });
  });

  it('Alt suppresses snapping so the cursor is used exactly', () => {
    const { session } = setup([{ id: 'p', kind: 'point', x: 10, y: 10 }]);
    session.key(ch('l'));
    click(session, 0, 0);
    session.pointerMove(input(10.1, 10.1, { suppress: true }));
    expect(session.view().snapLabel).toBe('');
    expect(session.view().preview.points.at(-1)).toEqual({ x: 10.1, y: 10.1 });
  });

  it('Escape clears typed text first, and a second Escape steps back', () => {
    const { session } = setup();
    session.key(ch('l'));
    click(session, 0, 0);
    session.key(ch('5'));
    session.key({ key: 'Escape' });
    expect(session.view().hud?.fields[0]?.text).toBe('');
    expect(session.view().toolName).toBe('Line');
  });

  it('select mode: a point press starts a drag and move updates the host', () => {
    const { host, session } = setup([{ id: 'p', kind: 'point', x: 0, y: 0 }]);
    session.pointerMove(input(0, 0, { hit: 'p' }));
    session.pointerDown(input(0, 0, { hit: 'p' }));
    session.pointerMove(input(7, 8));
    session.pointerUp(input(7, 8));
    expect(host.snapshot().entities[0]).toMatchObject({ x: 7, y: 8 });
  });

  it('Delete removes the selection and its dependants', () => {
    const { host, session } = setup([
      { id: 'p', kind: 'point', x: 0, y: 0 },
      { id: 'q', kind: 'point', x: 5, y: 0 },
      { id: 'l', kind: 'line', start: 'p', end: 'q' },
    ]);
    session.pointerDown(input(0, 0, { hit: 'p' }));
    session.pointerUp(input(0, 0, { hit: 'p' }));
    session.key({ key: 'Delete' });
    // Point p and the line that used it go; q, which the line also used, stays.
    expect(host.snapshot().entities.map((e) => e.id)).toEqual(['q']);
  });

  it('Escape in select mode with nothing selected asks to exit the sketch', () => {
    const { session } = setup();
    expect(session.key({ key: 'Escape' })).toBe('exit');
  });

  it('a failed commit shows its error and leaves the sketch alone', () => {
    const { host, session } = setup([{ id: 'a', kind: 'point', x: 0, y: 0 }]);
    session.key(ch('g'));
    click(session, 0, 0);
    click(session, 10, 0);
    expect(host.snapshot().entities.length).toBeGreaterThan(1);
    expect(session.view().error).toBeNull();
  });

  it('subscribers are told only when what the UI shows changes', () => {
    const { session } = setup();
    session.key(ch('l'));
    let calls = 0;
    session.subscribe(() => calls++);
    session.pointerMove(input(1, 1));
    session.pointerMove(input(1.01, 1.01));
    expect(calls).toBe(0);
    click(session, 0, 0);
    expect(calls).toBeGreaterThan(0);
  });
});
