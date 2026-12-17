/**
 * ISO metric thread grooves on the real kernel. Each case cuts the groove from a rod (external) or from a block with a bore
 * (internal) with the existing `cut` operation, and checks the result's volume against the hand value: the body's volume
 * less the groove's volume inside it (Pappus, A * 2 pi * r_c * turns). The groove's own volume is checked against its
 * hand value too. Research: docs/RESEARCH/R6_SWEEP_LOFT_THREAD_IMPORT.md section 5.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { KernelSession } from '../src/session.js';
import { KernelError } from '../src/errors.js';
import { threadGeometry } from '../src/thread.js';
import { verifyHistory } from './helpers.js';
import type { KernelResult, ShapeToken } from '../src/contract.js';
import type { ThreadSpec } from '../src/thread.js';

let s: KernelSession;
beforeAll(async () => {
  s = await KernelSession.create();
});
afterAll(() => s.disposeSync());

const within = (actual: number, hand: number, relTol = 1e-3) =>
  expect(Math.abs(actual - hand) / Math.abs(hand), `volume ${actual} against hand ${hand}`).toBeLessThanOrEqual(relTol);

async function groove(spec: ThreadSpec): Promise<KernelResult> {
  return s.run({ op: 'thread', ...spec, origin: spec.origin ?? [0, 0, 0], axis: spec.axis ?? [0, 0, 1] }, []);
}

/** The body the groove is cut from, and its hand volume: rod (external) or drilled block (internal). */
async function bodyFor(spec: ThreadSpec): Promise<{ body: ShapeToken; hand: number; release: ShapeToken[] }> {
  const geo = threadGeometry(spec);
  const L = spec.length;
  const release: ShapeToken[] = [];
  if (spec.kind === 'external') {
    const rod = (await s.run({ op: 'cylinder', radius: geo.bodyRadius, height: L }, [])).shape;
    release.push(rod);
    return { body: rod, hand: Math.PI * geo.bodyRadius ** 2 * L - geo.voidInside, release };
  }
  const outer = spec.diameter / 2 + 2;
  const block = (await s.run({ op: 'cylinder', radius: outer, height: L }, [])).shape;
  release.push(block);
  const bore = (await s.run({ op: 'cylinder', radius: geo.bodyRadius, height: L + 2 }, [])).shape;
  release.push(bore);
  const bore2 = (await s.run({ op: 'translate', x: 0, y: 0, z: -1 }, [bore])).shape;
  release.push(bore2);
  const drilled = (await s.run({ op: 'cut' }, [block, bore2])).shape;
  release.push(drilled);
  return { body: drilled, hand: Math.PI * (outer ** 2 - geo.bodyRadius ** 2) * L - geo.voidInside, release };
}

describe('thread: the geometry against the ISO constants', () => {
  it('M6x1 external, 12 mm, exact cover: the void inside the rod is 71.548 mm^3 (research section 5)', () => {
    const g = threadGeometry({ kind: 'external', diameter: 6, pitch: 1, length: 12, hand: 'right' });
    expect(g.voidInside).toBeCloseTo(71.548, 2);
    expect(g.bodyRadius).toBeCloseTo(3, 9);
  });

  it('M6x1 internal, 12 mm: the bore is the minor diameter 4.917 (d - 1.08253 P), and the void inside is 47.581 mm^3', () => {
    const g = threadGeometry({ kind: 'internal', diameter: 6, pitch: 1, length: 12, hand: 'right' });
    expect(g.bodyRadius * 2).toBeCloseTo(4.91746, 4);
    expect(g.voidInside).toBeCloseTo(47.581, 2);
  });

  it('a clearance moves the external crest in by half of it, and the internal bore out by half of it', () => {
    const e = threadGeometry({ kind: 'external', diameter: 6, pitch: 1, length: 12, hand: 'right', clearance: 0.2 });
    const i = threadGeometry({ kind: 'internal', diameter: 6, pitch: 1, length: 12, hand: 'right', clearance: 0.2 });
    expect(e.bodyRadius).toBeCloseTo(2.9, 9);
    expect(i.bodyRadius).toBeCloseTo((6 - 1.08253) / 2 + 0.1, 9);
  });
});

/**
 * The full matrix (three sizes, both kinds, clearance 0 and 0.15, both hands), the cut of each groove into a body, and the
 * 50-repeat memory run take about 450 s. They run only with CAD_KERNEL_FULL_THREAD=1. The default run (about 35 s) builds
 * and checks the grooves of one size per kind, both hands: M3x0.5 external with clearance 0.15 (the cover overlap is
 * shortened there) and M6x1 internal with no clearance. Its cut and history coverage is the M6x1 external history test.
 */
const FULL = process.env.CAD_KERNEL_FULL_THREAD === '1';
const sizes: { name: string; d: number; P: number; L: number }[] = [
  { name: 'M3x0.5', d: 3, P: 0.5, L: 12 },
  { name: 'M6x1', d: 6, P: 1, L: 12 },
  { name: 'M12x1.75', d: 12, P: 1.75, L: 24 },
];
const cases = FULL
  ? sizes.flatMap((z) => (['external', 'internal'] as const).flatMap((kind) => [0, 0.15].map((clearance) => ({ ...z, kind, clearance, cut: true }))))
  : [
      { ...sizes[0]!, kind: 'external' as const, clearance: 0.15, cut: false },
      { ...sizes[1]!, kind: 'internal' as const, clearance: 0, cut: false },
    ];

describe.each(cases)('thread $name $kind clearance $clearance: the groove and the cut', ({ name, d, P, L, kind, clearance, cut }) => {
  for (const hand of ['right', 'left'] as const) {
    const label = `${name} ${kind}${clearance ? ` clearance ${clearance}` : ''} ${hand}-hand`;
    it(`${label}: the groove is valid with its hand volume, and the cut matches body less void`, async () => {
      const spec: ThreadSpec = { kind, diameter: d, pitch: P, length: L, hand, clearance };
      const g = await groove({ kind, diameter: d, pitch: P, length: L, hand, clearance });
      expect(g.solids).toBe(1);
      expect(s.properties(g.shape).valid).toBe(true);
      within(g.volume, threadGeometry(spec).grooveVolume);
      if (!cut) {
        s.releaseSync(g.shape);
        return;
      }

      const b = await bodyFor(spec);
      const result = await s.run({ op: 'cut' }, [b.body, g.shape]);
      expect(result.solids).toBe(1);
      expect(s.properties(result.shape).valid).toBe(true);
      within(result.volume, b.hand);
      verifyHistory(s, result, [b.body, g.shape], label);
      s.releaseSync(result.shape);
      s.releaseSync(g.shape);
      for (const t of b.release) s.releaseSync(t);
    });
  }
});

describe.each(FULL ? sizes : [sizes[0]!])('thread $name: the groove faces are named', ({ name, d, P, L }) => {
  it(`${name} external groove: its faces are named by role and patch, with both ends`, async () => {
    const g = await groove({ kind: 'external', diameter: d, pitch: P, length: L, hand: 'right' });
    const names = g.faces.map((f) => f.origin ?? '');
    const unnamed = g.faces.filter((f) => f.origin === undefined).map((f) => f.index);
    expect(unnamed, 'faces with no name').toEqual([]);
    for (const role of ['cover', 'flank-lower', 'root', 'flank-upper']) {
      expect(names.filter((n) => n.startsWith(`thread:${role}:`)).length, role).toBe((g.faces.length - 2) / 4);
    }
    expect(names).toContain('thread:end:origin');
    expect(names).toContain('thread:end:length');
    s.releaseSync(g.shape);
  });
});

describe('thread: the history of the cut', () => {
  it('after cutting an M6x1 external groove, every result face from the groove keeps its groove name', async () => {
    const spec: ThreadSpec = { kind: 'external', diameter: 6, pitch: 1, length: 12, hand: 'right' };
    const g = await groove(spec);
    const b = await bodyFor(spec);
    const cut = await s.run({ op: 'cut' }, [b.body, g.shape]);
    const grooveName = new Map(g.faces.map((f) => [f.index, f.origin]));
    const fromGroove = new Set<number>();
    const named = new Map<number, string>();
    for (const m of cut.history) {
      if (m.from.input !== 1 || m.from.kind !== 'face') continue;
      for (const to of m.to) {
        if (to.kind !== 'face') continue;
        fromGroove.add(to.index);
        const origin = grooveName.get(m.from.index);
        if (origin !== undefined) named.set(to.index, origin);
      }
    }
    expect(fromGroove.size, 'result faces from the groove').toBeGreaterThan(0);
    const unnamed = [...fromGroove].filter((f) => !named.has(f));
    expect(unnamed, 'groove-derived result faces with no name').toEqual([]);
    // Every root and cover patch that survives keeps a role name.
    expect([...named.values()].some((n) => n.startsWith('thread:root:'))).toBe(true);
    s.releaseSync(cut.shape);
    s.releaseSync(g.shape);
    for (const t of b.release) s.releaseSync(t);
  });
});

describe('thread: refusals and cancellation', () => {
  async function failure(fn: () => Promise<unknown>): Promise<KernelError> {
    try {
      await fn();
    } catch (e) {
      if (e instanceof KernelError) return e;
      throw e;
    }
    throw new Error('expected a KernelError');
  }

  it('a pitch above a quarter of the diameter is refused, as not an ISO thread', async () => {
    const err = await failure(() => groove({ kind: 'external', diameter: 6, pitch: 2, length: 12, hand: 'right' }));
    expect(err.code).toBe('INVALID_INPUT');
    expect(err.message).toContain('quarter of the diameter');
  });

  it('a length shorter than one pitch, a clearance of half a pitch or more, and a NaN diameter are refused', async () => {
    expect((await failure(() => groove({ kind: 'external', diameter: 6, pitch: 1, length: 0.5, hand: 'right' }))).code).toBe('INVALID_INPUT');
    expect((await failure(() => groove({ kind: 'external', diameter: 6, pitch: 1, length: 12, hand: 'right', clearance: 0.5 }))).code).toBe('INVALID_INPUT');
    expect((await failure(() => groove({ kind: 'external', diameter: Number.NaN, pitch: 1, length: 12, hand: 'right' }))).code).toBe('INVALID_INPUT');
  });

  it('an unknown hand or kind is refused', async () => {
    const hand = await failure(() => s.run({ op: 'thread', kind: 'external', diameter: 6, pitch: 1, length: 12, hand: 'up', origin: [0, 0, 0], axis: [0, 0, 1] } as never, []));
    expect(hand.code).toBe('INVALID_INPUT');
    const kind = await failure(() => s.run({ op: 'thread', kind: 'stud', diameter: 6, pitch: 1, length: 12, hand: 'right', origin: [0, 0, 0], axis: [0, 0, 1] } as never, []));
    expect(kind.code).toBe('INVALID_INPUT');
  });

  it('a cancellation before the groove starts is CANCELLED, and leaves no handle', async () => {
    const before = s.stats();
    const controller = new AbortController();
    controller.abort();
    const err = await failure(() => s.run({ op: 'thread', kind: 'external', diameter: 6, pitch: 1, length: 12, hand: 'right', origin: [0, 0, 0], axis: [0, 0, 1] }, [], { signal: controller.signal }));
    expect(err.code).toBe('CANCELLED');
    expect(s.stats()).toEqual(before);
  });

  it('after a refusal the session still makes a groove', async () => {
    const g = await groove({ kind: 'external', diameter: 6, pitch: 1, length: 12, hand: 'right' });
    within(g.volume, threadGeometry({ kind: 'external', diameter: 6, pitch: 1, length: 12, hand: 'right' }).grooveVolume);
    s.releaseSync(g.shape);
  });
});

describe('thread: memory', () => {
  const REPEATS = FULL ? 50 : 3;
  it(`making the groove${FULL ? ', cutting it,' : ''} and releasing everything ${REPEATS} times leaves the live handle and token counts where they started`, async () => {
    const spec: ThreadSpec = { kind: 'external', diameter: 6, pitch: 1, length: 12, hand: 'right' };
    const once = async () => {
      const g = await groove(spec);
      if (!FULL) {
        s.releaseSync(g.shape);
        return;
      }
      const b = await bodyFor(spec);
      const cut = await s.run({ op: 'cut' }, [b.body, g.shape]);
      s.releaseSync(cut.shape);
      s.releaseSync(g.shape);
      for (const t of b.release) s.releaseSync(t);
    };
    await once();
    const base = s.stats();
    for (let i = 0; i < REPEATS; i++) {
      await once();
      expect(s.stats(), `after thread ${i + 1}`).toEqual(base);
    }
  }, 600_000);
});
