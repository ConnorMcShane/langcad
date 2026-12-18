// Automatic constraint suggestions while drawing (P3-12): what the pointer nearly meets is named at the pointer, and
// is added with the line or arc when the user clicks. Cmd or Ctrl draws without relations. Only what the schema
// holds is suggested; the solver's check is in modelling/sketch-suggestions.real.test.ts.

import { describe, expect, it } from 'vitest';
import { frameFromReferencePlane } from '../plane/frame';
import { MemorySketchHost } from '../host/memory-host';
import { SketchSession, type PointerInput } from '../interaction/session';
import { createIdSource, type SketchConstraint, type SketchEntity } from '../model/types';
import { continuationCandidates } from '../snap/engine';
import type { SnapScene } from '../snap/types';

const frame = frameFromReferencePlane('plane-xy');
const input = (x: number, y: number, extra: Partial<PointerInput> = {}): PointerInput => ({
  cursor: { x, y },
  tolerance: 0.5,
  suppress: false,
  hit: null,
  additive: false,
  ...extra,
});

function setup(entities: SketchEntity[] = []) {
  const host = new MemorySketchHost(frame, { entities });
  const session = new SketchSession(host, { ids: createIdSource(100) });
  return { host, session };
}

function click(s: SketchSession, x: number, y: number, extra: Partial<PointerInput> = {}) {
  s.pointerMove(input(x, y, extra));
  s.pointerDown(input(x, y, extra));
  s.pointerUp(input(x, y, extra));
}

const kindsOf = (cs: readonly SketchConstraint[]) => cs.map((c) => c.constraint.kind);

/** A line from (0,0) to (20,0), and an arc centred at the origin from (10,0) to (0,10) (counter-clockwise). */
const LINE_AND_ARC: SketchEntity[] = [
  { id: 'a', kind: 'point', x: 0, y: 0 },
  { id: 'b', kind: 'point', x: 20, y: 0 },
  { id: 'l', kind: 'line', start: 'a', end: 'b' },
  { id: 'o', kind: 'point', x: 0, y: 0 },
  { id: 's', kind: 'point', x: 10, y: 0 },
  { id: 'e', kind: 'point', x: 0, y: 10 },
  { id: 'arc', kind: 'arc', center: 'o', start: 's', end: 'e' },
];

describe('suggestions while drawing a line', () => {
  it('a line that starts at a line end and runs on past it is suggested collinear with that line', () => {
    const { host, session } = setup(LINE_AND_ARC);
    session.key({ key: 'char', ch: 'l', shift: false });
    click(session, 20, 0);
    session.pointerMove(input(40, 0.1));
    expect(session.view().snapRelations).toBe('Collinear');
    click(session, 40, 0.1);
    const kinds = kindsOf(host.snapshot().constraints);
    expect(kinds).toContain('collinear');
    expect(kinds).toContain('coincident');
  });

  it('a line that starts at the end of an arc and leaves along its tangent is suggested tangent to that arc', () => {
    const { host, session } = setup(LINE_AND_ARC);
    session.key({ key: 'char', ch: 'l', shift: false });
    // The arc ends at (0,10), travelling counter-clockwise, so the tangent there runs towards -x.
    click(session, 0, 10);
    session.pointerMove(input(-30, 10.1));
    expect(session.view().snapRelations).toBe('Tangent');
    click(session, -30, 10.1);
    const tangent = host.snapshot().constraints.find((c) => c.constraint.kind === 'tangent');
    expect(tangent?.constraint).toMatchObject({ b: 'arc' });
  });

  it('a line that starts at a line end and runs horizontally from it is suggested horizontal', () => {
    const { host, session } = setup([{ id: 'p', kind: 'point', x: 0, y: 30 }]);
    session.key({ key: 'char', ch: 'l', shift: false });
    click(session, 0, 30);
    session.pointerMove(input(30, 30.1));
    expect(session.view().snapRelations).toBe('Horizontal');
    click(session, 30, 30.1);
    expect(kindsOf(host.snapshot().constraints)).toContain('horizontal');
  });

  it('Cmd or Ctrl held draws without relations: the point is still placed, and nothing is suggested', () => {
    const { host, session } = setup(LINE_AND_ARC);
    session.key({ key: 'char', ch: 'l', shift: false });
    click(session, 0, 10, { plain: true });
    session.pointerMove(input(-30, 10.1, { plain: true }));
    expect(session.view().snapRelations).toBe('No relations');
    click(session, -30, 10.1, { plain: true });
    expect(host.snapshot().entities.some((e) => e.kind === 'line' && e.id !== 'l')).toBe(true);
    expect(kindsOf(host.snapshot().constraints)).not.toContain('tangent');
    expect(kindsOf(host.snapshot().constraints)).not.toContain('coincident');
  });

  it('the snap name stays as before; the relations are a separate word at the pointer', () => {
    const { session } = setup(LINE_AND_ARC);
    session.key({ key: 'char', ch: 'l', shift: false });
    session.pointerMove(input(20.1, 0.1));
    expect(session.view().snapLabel).toBe('Endpoint');
    expect(session.view().snapRelations).toBe('Coincident');
  });

  it('a point the pointer nearly meets on a curve is stored as a point-on-curve relation', () => {
    const { host, session } = setup([{ id: 'a', kind: 'point', x: 0, y: 0 }, { id: 'b', kind: 'point', x: 100, y: 0 }, { id: 'l1', kind: 'line', start: 'a', end: 'b' }]);
    session.key({ key: 'char', ch: 'l', shift: false });
    click(session, 30, 0.1);
    click(session, 30, 40);
    expect(kindsOf(host.snapshot().constraints)).toContain('pointOnCurve');
  });
});

describe('continuation candidates', () => {
  // The curves of the arc and line, as the snap engine reads them: only the curve list matters here.
  const scene = (): SnapScene => {
    const arc = { kind: 'arc' as const, c: { x: 0, y: 0 }, r: 10, a0: 0, sweep: Math.PI / 2 };
    const line = { kind: 'line' as const, a: { x: 0, y: 0 }, b: { x: 20, y: 0 } };
    return {
      points: [],
      curves: [
        { entityId: 'arc', curve: arc, construction: false },
        { entityId: 'l', curve: line, construction: false, ends: [{ entity: 'a', point: 'self' }, { entity: 'b', point: 'self' }] },
      ],
    };
  };

  it('from an arc end, the ray runs along the tangent; from a line end, along the line', () => {
    const s = scene();
    const arcHit = continuationCandidates(s, [{ p: { x: 0, y: 10 }, ref: null }], { x: -30, y: 10 }, 0.5);
    expect(arcHit).toHaveLength(1);
    expect(arcHit[0]!.implies).toEqual([{ kind: 'tangent', to: 'arc' }]);
    const lineHit = continuationCandidates(s, [{ p: { x: 20, y: 0 }, ref: null }], { x: 40, y: 0 }, 0.5);
    expect(lineHit.some((c) => c.implies.some((i) => i.kind === 'collinear' && i.to === 'l'))).toBe(true);
  });

  it('a pointer behind the anchor, or off the ray, is not a continuation', () => {
    const s = scene();
    expect(continuationCandidates(s, [{ p: { x: 20, y: 0 }, ref: null }], { x: 10, y: 0 }, 0.5)).toEqual([]);
    expect(continuationCandidates(s, [{ p: { x: 20, y: 0 }, ref: null }], { x: 40, y: 5 }, 0.5)).toEqual([]);
  });

  it('an anchor that is not the end of a line or arc gives no continuation', () => {
    const s = scene();
    expect(continuationCandidates(s, [{ p: { x: 5, y: 5 }, ref: null }], { x: 30, y: 5 }, 0.5)).toEqual([]);
  });
});
