// P3-03b: Point on curve and Collinear are Constraints-menu methods, with their own picks, refusals and symbols. Each case
// drives the real session with pointer presses, the way the user does, and reads the constraint the host stores.

import { describe, expect, it } from 'vitest';
import { frameFromReferencePlane } from '../plane/frame';
import { MemorySketchHost } from '../host/memory-host';
import { SketchSession, type PointerInput } from '../interaction/session';
import { createIdSource, type SketchConstraint, type SketchEntity } from '../model/types';
import { CONSTRAINT_METHODS, acceptFor, buildConstraint, promptFor, refusalFor } from '../tools/constraint-choice';
import { TOOL_CATALOG, methodsOf, toolForKey } from '../tools/catalog';

const frame = frameFromReferencePlane('plane-xy');
const input = (x: number, y: number, extra: Partial<PointerInput> = {}): PointerInput => ({
  cursor: { x, y },
  tolerance: 0.5,
  suppress: false,
  hit: null,
  additive: false,
  ...extra,
});
const ch = (c: string) => ({ key: 'char' as const, ch: c, shift: false });

/** A 100 x 60 rectangle, a free point q, and a circle hole (centre hc) inside it. */
const SHEET: SketchEntity[] = [
  { id: 'p1', kind: 'point', x: 0, y: 0 },
  { id: 'p2', kind: 'point', x: 100, y: 0 },
  { id: 'p3', kind: 'point', x: 100, y: 60 },
  { id: 'p4', kind: 'point', x: 0, y: 60 },
  { id: 'bottom', kind: 'line', start: 'p1', end: 'p2' },
  { id: 'right', kind: 'line', start: 'p2', end: 'p3' },
  { id: 'top', kind: 'line', start: 'p3', end: 'p4' },
  { id: 'left', kind: 'line', start: 'p4', end: 'p1' },
  { id: 'q', kind: 'point', x: 30, y: 20 },
  { id: 'hc', kind: 'point', x: 50, y: 30 },
  { id: 'hole', kind: 'circle', center: 'hc', radius: 5 },
];

/** Starts a tool by its shortcut key when it has one (B), or by its kind when it has none (point on curve). */
function setup(tool: 'b' | 'pointOnCurve') {
  const host = new MemorySketchHost(frame, { entities: SHEET });
  const session = new SketchSession(host, { ids: createIdSource(100) });
  if (tool === 'b') session.key(ch('b'));
  else session.setMode('pointOnCurve');
  return { host, session };
}

function constraints(host: MemorySketchHost): readonly SketchConstraint[] {
  return host.snapshot().constraints;
}

describe('constraint methods: point on curve and collinear', () => {
  it('a point on a line: the point, then the line body, stores pointOnCurve against the line', () => {
    const { session, host } = setup('pointOnCurve');
    session.pointerDown(input(30, 20, { hit: 'q' }));
    expect(session.view().error).toBeNull();
    session.pointerDown(input(30, 0, { hit: 'bottom' }));
    expect(session.view().error).toBeNull();
    expect(constraints(host).at(-1)!.constraint).toEqual({ kind: 'pointOnCurve', point: { entity: 'q', point: 'self' }, curve: 'bottom' });
  });

  it('a point on a circle: the point, then the circle, stores pointOnCurve against the circle', () => {
    const { session, host } = setup('pointOnCurve');
    session.pointerDown(input(30, 20, { hit: 'q' }));
    session.pointerDown(input(55, 30, { hit: 'hole' }));
    expect(constraints(host).at(-1)!.constraint).toEqual({ kind: 'pointOnCurve', point: { entity: 'q', point: 'self' }, curve: 'hole' });
  });

  it('the line body is not a point: as the first pick it is refused in words and nothing is stored', () => {
    const { session, host } = setup('pointOnCurve');
    const before = constraints(host).length;
    session.pointerDown(input(50, 0, { hit: 'bottom' }));
    expect(session.view().error).toContain('Point on curve needs a point first');
    expect(constraints(host).length).toBe(before);
  });

  it('two lines: collinear stores the two lines, first then second', () => {
    const { session, host } = setup('b');
    session.pointerDown(input(50, 0, { hit: 'bottom' }));
    expect(session.view().error).toBeNull();
    session.pointerDown(input(50, 60, { hit: 'top' }));
    expect(constraints(host).at(-1)!.constraint).toEqual({ kind: 'collinear', a: 'bottom', b: 'top' });
  });

  it('collinear refuses a circle as either pick, with the reason', () => {
    const { session, host } = setup('b');
    const before = constraints(host).length;
    session.pointerDown(input(55, 30, { hit: 'hole' }));
    expect(session.view().error).toContain('Collinear needs two lines');
    expect(constraints(host).length).toBe(before);
  });

  it('the two methods are in the Constraints menu with the thirteen, and point on curve has no shortcut to clash with Trim or Extend', () => {
    expect(TOOL_CATALOG.find((t) => t.kind === 'pointOnCurve')!.key).toBeUndefined();
    expect(CONSTRAINT_METHODS).toHaveLength(13);
    expect(methodsOf('constraints').map((t) => t.kind)).toContain('pointOnCurve');
    expect(methodsOf('constraints').map((t) => t.kind)).toContain('collinear');
    // Keys are unique across every sketch tool and constraint, and each key selects its own tool (no shadowing).
    const keyed = TOOL_CATALOG.filter((t) => t.key !== undefined);
    const keys = keyed.map((t) => `${t.key}|${t.shift ? 'shift' : ''}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const t of keyed) expect(toolForKey(t.key!, t.shift)).toBe(t.kind);
  });

  it('each pick set makes its constraint, and the rules say what each step takes', () => {
    expect(buildConstraint('collinear', [{ kind: 'line', id: 'a', at: { x: 0, y: 0 } }, { kind: 'line', id: 'b', at: { x: 0, y: 0 } }])).toEqual({
      kind: 'collinear',
      a: 'a',
      b: 'b',
    });
    expect(acceptFor('collinear', []).line).toBe(true);
    expect(acceptFor('pointOnCurve', []).point).toBe(true);
    expect(acceptFor('pointOnCurve', [{ kind: 'point', sel: { entity: 'q', point: 'self' }, at: { x: 0, y: 0 } }]).curve).toBe(true);
    expect(promptFor('pointOnCurve', [])).toBe('Pick the point, or the end of a line.');
    expect(promptFor('collinear', [])).toBe('Pick the first line.');
    expect(refusalFor('collinear', [])).toBe('Collinear needs two lines.');
  });
});
