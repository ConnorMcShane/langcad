import { describe, expect, it } from 'vitest';
import { frameFromReferencePlane } from '../plane/frame';
import { SYMBOL_OFFSETS, overlaps, placeSymbol } from '../render/symbol-layout';
import { MemorySketchHost } from '../host/memory-host';
import { SketchSession, type PointerInput } from '../interaction/session';
import { createIdSource, type SketchConstraint, type SketchEntity, type SketchConstraintKind } from '../model/types';

/** Tests for the review of P3-05 and P3-06: duplicate sizes, contradictions, radius and diameter, and point roles. */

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

/** A 60 x 30 rectangle, a circle k (radius 8) at (30,15), and a point c2 at (20,25) that sits off every line. */
const ENTITIES: SketchEntity[] = [
  { id: 'a', kind: 'point', x: 0, y: 0 },
  { id: 'b', kind: 'point', x: 60, y: 0 },
  { id: 'c', kind: 'point', x: 60, y: 30 },
  { id: 'd', kind: 'point', x: 0, y: 30 },
  { id: 'o', kind: 'point', x: 30, y: 15 },
  { id: 'l1', kind: 'line', start: 'a', end: 'b' },
  { id: 'l2', kind: 'line', start: 'b', end: 'c' },
  { id: 'l3', kind: 'line', start: 'c', end: 'd' },
  { id: 'k', kind: 'circle', center: 'o', radius: 8 },
];

function setup(extra: SketchConstraint[] = []) {
  const host = new MemorySketchHost(frame, { entities: ENTITIES });
  if (extra.length) host.addEntities({ entities: [], constraints: extra, deferred: [] });
  const session = new SketchSession(host, { ids: createIdSource(100) });
  return { host, session };
}

const c = (id: string, constraint: SketchConstraintKind): SketchConstraint => ({ id, enabled: true, constraint });
const kindsOf = (host: MemorySketchHost) => host.snapshot().constraints.map((x) => x.constraint);
const sizes = (host: MemorySketchHost) => host.snapshot().constraints.filter((x) => 'value' in x.constraint);

describe('H1: the same two points, one size when the geometry makes them one', () => {
  const held = [c('dw', { kind: 'horizontalDistance', a: { entity: 'a', point: 'self' }, b: { entity: 'b', point: 'self' }, value: { expr: '60 mm' } }), c('h1', { kind: 'horizontal', line: 'l1' })];

  it('a line held horizontal, with a 60 mm horizontal size: dimensioning the line opens that 60 for any placement', () => {
    for (const at of [
      [30, -14],
      [70, -40],
    ] as const) {
      const { session, host } = setup(held);
      session.key(ch('d'));
      session.pointerDown(input(30, -5, { hit: 'l1' }));
      session.pointerDown(input(at[0], at[1]));
      expect(session.view().valueBox).toMatchObject({ text: '60' });
      expect(session.commitDimensionValue('75')).toBeNull();
      expect(sizes(host)).toHaveLength(1);
      expect(sizes(host)[0]!.constraint).toMatchObject({ kind: 'horizontalDistance', value: { expr: '75 mm' } });
    }
  });

  it('the same two points picked in swapped order open the same size', () => {
    const { session, host } = setup(held);
    session.key(ch('d'));
    session.pointerDown(input(60, 0, { hit: 'b' }));
    session.pointerDown(input(0, 0, { hit: 'a' }));
    session.pointerDown(input(30, -10));
    expect(session.view().valueBox).toMatchObject({ text: '60' });
    expect(session.commitDimensionValue('61')).toBeNull();
    expect(sizes(host)).toHaveLength(1);
  });

  it('on a sloping pair with no held line, horizontal and aligned are different sizes and both are added', () => {
    const { session, host } = setup([c('dx', { kind: 'horizontalDistance', a: { entity: 'a', point: 'self' }, b: { entity: 'c', point: 'self' }, value: { expr: '60 mm' } })]);
    session.key(ch('d'));
    session.pointerDown(input(0, 0, { hit: 'a' }));
    session.pointerDown(input(60, 30, { hit: 'c' }));
    session.pointerDown(input(90, 70));
    expect(session.view().valueBox).toMatchObject({ unit: 'mm' });
    expect(session.commitDimensionValue('70')).toBeNull();
    expect(sizes(host)).toHaveLength(2);
    expect(kindsOf(host).map((k) => ('kind' in k ? k.kind : ''))).toContain('distance');
  });
});

describe('H2: contradictions are refused in plain words, and only these', () => {
  it('horizontal on a line that is already vertical', () => {
    const { session, host } = setup([c('v', { kind: 'vertical', line: 'l2' })]);
    session.key(ch('h'));
    session.pointerDown(input(60, 15, { hit: 'l2' }));
    expect(session.view().error).toBe('This line is already vertical.');
    expect(kindsOf(host)).toHaveLength(1);
  });

  it('vertical on a line that is already horizontal', () => {
    const { session, host } = setup([c('h', { kind: 'horizontal', line: 'l1' })]);
    session.key(ch('i'));
    session.pointerDown(input(30, 0, { hit: 'l1' }));
    expect(session.view().error).toBe('This line is already horizontal.');
    expect(kindsOf(host)).toHaveLength(1);
  });

  it('parallel on a pair that is already perpendicular, in either order', () => {
    const { session, host } = setup([c('p', { kind: 'perpendicular', a: 'l1', b: 'l2' })]);
    session.key(ch('k'));
    session.pointerDown(input(60, 15, { hit: 'l2' }));
    session.pointerDown(input(30, 0, { hit: 'l1' }));
    expect(session.view().error).toBe('These lines are already perpendicular.');
    expect(kindsOf(host)).toHaveLength(1);
  });

  it('perpendicular between two lines that are both horizontal', () => {
    const { session, host } = setup([c('h1', { kind: 'horizontal', line: 'l1' }), c('h3', { kind: 'horizontal', line: 'l3' })]);
    session.key(ch('n'));
    session.pointerDown(input(30, 0, { hit: 'l1' }));
    session.pointerDown(input(30, 30, { hit: 'l3' }));
    expect(session.view().error).toBe('Both lines are horizontal, so they cannot be perpendicular.');
    expect(kindsOf(host)).toHaveLength(2);
  });

  it('parallel between one horizontal and one vertical line', () => {
    const { session, host } = setup([c('h1', { kind: 'horizontal', line: 'l1' }), c('v2', { kind: 'vertical', line: 'l2' })]);
    session.key(ch('k'));
    session.pointerDown(input(30, 0, { hit: 'l1' }));
    session.pointerDown(input(60, 15, { hit: 'l2' }));
    expect(session.view().error).toBe('A horizontal line cannot be parallel to a vertical line.');
    expect(kindsOf(host)).toHaveLength(2);
  });

  it('two horizontal lines may be parallel: that is not a contradiction', () => {
    const { session, host } = setup([c('h1', { kind: 'horizontal', line: 'l1' }), c('h3', { kind: 'horizontal', line: 'l3' })]);
    session.key(ch('k'));
    session.pointerDown(input(30, 0, { hit: 'l1' }));
    session.pointerDown(input(30, 30, { hit: 'l3' }));
    expect(session.view().error).toBeNull();
    expect(kindsOf(host)).toHaveLength(3);
  });
});

describe('M1: radius and diameter convert exactly, and keep the expression', () => {
  const radius8 = c('dr', { kind: 'radius', entity: 'k', value: { expr: '8 mm' } });

  it('a typed diameter on a stored radius stores the expression divided by 2, not a rounded number', () => {
    const { session, host } = setup([radius8]);
    session.key(ch('d'));
    session.pointerDown(input(38, 15, { hit: 'k' }));
    session.pointerDown(input(30, -30));
    expect(session.view().valueBox).toMatchObject({ text: '16' });
    expect(session.commitDimensionValue('7.1')).toBeNull();
    expect(sizes(host)).toHaveLength(1);
    expect(sizes(host)[0]!.constraint).toMatchObject({ kind: 'radius', value: { expr: '(7.1 mm) / 2' } });
  });

  it('the box shows the diameter again after the edit, without float noise', () => {
    const { session, host } = setup([radius8]);
    session.key(ch('d'));
    session.pointerDown(input(38, 15, { hit: 'k' }));
    session.pointerDown(input(30, -30));
    session.commitDimensionValue('7.1');
    expect(sizes(host)[0]!.constraint).toMatchObject({ value: { expr: '(7.1 mm) / 2' } });
    session.pointerDown(input(38, 15, { hit: 'k' }));
    session.pointerDown(input(30, -30));
    expect(session.view().valueBox).toMatchObject({ text: '7.1' });
  });

  it('an expression typed as a diameter is kept inside the stored radius', () => {
    const { session, host } = setup([radius8]);
    session.key(ch('d'));
    session.pointerDown(input(38, 15, { hit: 'k' }));
    session.pointerDown(input(30, -30));
    expect(session.commitDimensionValue('2 * 5 mm')).toBeNull();
    expect(sizes(host)[0]!.constraint).toMatchObject({ kind: 'radius', value: { expr: '(2 * 5 mm) / 2' } });
  });
});

describe('M3: refusals instead of silent choices', () => {
  it("a line's own two ends are refused as coincident", () => {
    const { session, host } = setup();
    session.key(ch('o'));
    session.pointerDown(input(2, 1, { hit: 'l1' }));
    session.pointerDown(input(58, 1, { hit: 'l1' }));
    expect(session.view().error).toBe("A line's two ends cannot be coincident.");
    expect(kindsOf(host)).toHaveLength(0);
  });

  it("a midpoint of a line about its own end is refused", () => {
    const { session, host } = setup();
    session.key(ch('m'));
    session.pointerDown(input(30, 0, { hit: 'l1' }));
    session.pointerDown(input(58, 1, { hit: 'l1' }));
    expect(session.view().error).toBe("A line's end cannot be its own midpoint.");
    expect(kindsOf(host)).toHaveLength(0);
  });

  it('coincident on a circle edge is refused, not moved to the centre', () => {
    const { session, host } = setup();
    session.key(ch('o'));
    session.pointerDown(input(38, 15, { hit: 'k' }));
    expect(session.view().error).toBe('Point on a circle is not available yet.');
    // Nothing was picked from the circle: the next point is the first pick, and no constraint results.
    session.pointerDown(input(0, 0, { hit: 'a' }));
    expect(session.view().error).toBeNull();
    expect(kindsOf(host)).toHaveLength(0);
  });

  it('coincident on a circle centre is still allowed: the centre is a point of the circle', () => {
    const { session, host } = setup();
    session.key(ch('o'));
    session.pointerDown(input(30, 15, { hit: 'k' }));
    session.pointerDown(input(0, 0, { hit: 'a' }));
    expect(session.view().error).toBeNull();
    expect(kindsOf(host)).toHaveLength(1);
  });
});

describe('M2: symbol placement beside geometry, dots when crowded, hidden when nothing fits', () => {
  const FULL = { w: 18, h: 18 };
  const at = { x: 100, y: 100 };

  it('never sits on its anchor point', () => {
    const p = placeSymbol(at, FULL, [], false);
    expect(p.kind).toBe('chip');
    if (p.kind !== 'hidden') {
      const cx = p.rect.x + p.rect.w / 2;
      const cy = p.rect.y + p.rect.h / 2;
      expect(Math.hypot(cx - at.x, cy - at.y)).toBeGreaterThanOrEqual(10);
    }
  });

  it('takes the next offset when the first is covered, and never overlaps what is taken', () => {
    const first = placeSymbol(at, FULL, [], false);
    if (first.kind !== 'chip') throw new Error('expected a chip');
    const second = placeSymbol(at, FULL, [first.rect], false);
    expect(second.kind).toBe('chip');
    if (second.kind !== 'chip') throw new Error('expected a chip');
    expect(overlaps(second.rect, first.rect)).toBe(false);
  });

  it('becomes a dot when every full-size offset is covered', () => {
    const taken = SYMBOL_OFFSETS.map(([dx, dy]) => ({ x: at.x + dx - 9, y: at.y + dy - 9, w: 18, h: 18 }));
    const p = placeSymbol(at, FULL, taken.slice(1), false);
    expect(p.kind).toBe('dot');
    if (p.kind === 'dot') expect(p.rect.w).toBe(6);
  });

  it('is hidden when not even a dot fits', () => {
    const everywhere = [{ x: 0, y: 0, w: 400, h: 400 }];
    expect(placeSymbol(at, FULL, everywhere, false)).toEqual({ kind: 'hidden' });
  });

  it('a lit symbol stays full size even where a dot would fit', () => {
    const everywhere = [{ x: 0, y: 0, w: 400, h: 400 }];
    const p = placeSymbol(at, FULL, everywhere, true);
    expect(p.kind).toBe('chip');
  });
});

describe('L2: the stage text says what a click does next', () => {
  it('after one point, the stage asks for a second point', () => {
    const { session } = setup();
    session.key(ch('d'));
    session.pointerDown(input(0, 0, { hit: 'a' }));
    expect(session.view().stage).toBe('Pick a second point or a line');
  });

  it('after one line, a click places the length', () => {
    const { session } = setup();
    session.key(ch('d'));
    session.pointerDown(input(30, 0, { hit: 'l1' }));
    expect(session.view().stage).toBe('Click to place the length');
  });
});

describe('L3: fix picks an end, and refuses the body of a line', () => {
  it('a click on the body of a line is refused, and nothing is fixed', () => {
    const { session, host } = setup();
    session.key(ch('z'));
    session.pointerDown(input(30, 0, { hit: 'l1' }));
    expect(session.view().error).toBe('Pick a point to fix.');
    expect(kindsOf(host)).toHaveLength(0);
  });

  it('a click near an end fixes that end', () => {
    const { session, host } = setup();
    session.key(ch('z'));
    session.pointerDown(input(2, 1, { hit: 'l1' }));
    expect(kindsOf(host)).toEqual([{ kind: 'fixed', point: { entity: 'l1', point: 'start' } }]);
  });
});

describe('M1 conversion: no growth, no empty undo, parameter expressions come back as typed', () => {
  const radius8 = c('dr', { kind: 'radius', entity: 'k', value: { expr: '8 mm' } });
  const openDiameter = (session: SketchSession) => {
    session.key(ch('d'));
    session.pointerDown(input(38, 15, { hit: 'k' }));
    session.pointerDown(input(30, -30));
  };

  it('opening the same diameter three times without a change adds no undo step and keeps the stored size', () => {
    const { session, host } = setup();
    // The radius is added as the first undo step. Undoing once must remove it: so the no-op opens added none.
    host.addEntities({ entities: [], constraints: [radius8], deferred: [] });
    for (let i = 0; i < 3; i++) {
      openDiameter(session);
      expect(session.commitDimensionValue('16')).toBeNull();
    }
    expect(sizes(host)[0]!.constraint).toMatchObject({ value: { expr: '8 mm' } });
    expect(session.undo().ok).toBe(true);
    expect(host.snapshot().constraints.find((x) => x.id === 'dr')).toBeUndefined();
  });

  it('changing the diameter twice stores the new size once each time, without nesting', () => {
    const { session, host } = setup([radius8]);
    openDiameter(session);
    expect(session.commitDimensionValue('20')).toBeNull();
    openDiameter(session);
    expect(session.view().valueBox).toMatchObject({ text: '20' });
    expect(session.commitDimensionValue('22')).toBeNull();
    expect(sizes(host)[0]!.constraint).toMatchObject({ value: { expr: '(22 mm) / 2' } });
  });

  it('a stored parameter expression for the diameter comes back exactly as typed, and unchanged it adds nothing', () => {
    const { session, host } = setup([c('dr', { kind: 'radius', entity: 'k', value: { expr: '(width + 2) / 2' } })]);
    openDiameter(session);
    expect(session.view().valueBox).toMatchObject({ text: 'width + 2' });
    expect(session.commitDimensionValue('width + 2')).toBeNull();
    expect(sizes(host)[0]!.constraint).toMatchObject({ value: { expr: '(width + 2) / 2' } });
  });
});
