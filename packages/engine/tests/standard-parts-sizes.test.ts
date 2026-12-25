// Every ball bearing and every motor on the real kernel: one solid each, of the size in its table. A few in each program, which is quicker.
import { BALL_BEARINGS, MOTORS, standardSizes } from '@cad/document';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProgram, type Built } from '../src/index';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

const codes = (b: Built): string[] => b.report.diagnostics.map((d) => d.code);
const two = (x: number): number => Number(x.toFixed(2)) + 0;
const box = (b: Built, id: string): number[][] => {
  const f = b.report.bodies.find((x) => x.id === id)!;
  return [f.min, f.max].map((p) => p.map(two));
};
const groups = (all: readonly string[], n: number): (readonly [string, readonly string[]])[] =>
  Array.from({ length: Math.ceil(all.length / n) }, (_, i) => all.slice(i * n, (i + 1) * n)).map((g) => [g.join(', '), g] as const);

describe('the sizes of standard parts', () => {
  it.each(groups(standardSizes('bearing'), 12))('bearings %s', async (_name, some) => {
    const b = await buildProgram(engine, `model("A")\n${some.map((k, i) => `b${i} = bearing("${k}", at: (${i * 100}, 0, 0))`).join('\n')}\n`);
    expect(codes(b)).toEqual([]);
    some.forEach((k, i) => {
      const s = BALL_BEARINGS[k]!;
      // The flange rests on the face at 0, and the rest is in the hole.
      const half = (s.flange?.across ?? s.outside) / 2;
      const up = s.flange?.high ?? s.width;
      expect(box(b, `b${i}`)).toEqual([[i * 100 - half, -half, up - s.width], [i * 100 + half, half, up]].map((p) => p.map(two)));
    });
  });

  it.each(groups(Object.keys(MOTORS), 6))('motors %s', async (_name, some) => {
    const b = await buildProgram(engine, `model("A")\n${some.map((k, i) => `m${i} = motor("${k}", at: (${i * 150}, 0, 0))`).join('\n')}\n`);
    expect(codes(b)).toEqual([]);
    some.forEach((k, i) => {
      const m = MOTORS[k]!;
      expect(`${k}: ${b.report.bodies.find((x) => x.id === `m${i}`)!.solids}`).toBe(`${k}: 1`);
      const side = (axis: 0 | 1, s: -1 | 1): number => s * Math.max(m.shaft.across / 2, ...m.solids.map((x) => s * (x.at?.[axis] ?? 0) + ('round' in x ? x.round : x.box[axis]) / 2));
      const low = Math.min(-1, ...m.solids.map((x) => (x.from === 'back' ? -m.length! : x.from)));
      expect(box(b, `m${i}`)).toEqual([[i * 150 + side(0, -1), side(1, -1), low], [i * 150 + side(0, 1), side(1, 1), Math.max(m.shaft.high, ...m.solids.map((x) => x.to))]].map((p) => p.map(two)));
    });
  });

  it('the first motors have the size of their data, and turn with turn:', async () => {
    const b = await buildProgram(engine, `model("A")\n${Object.keys(MOTORS).slice(0, 4).map((k, i) => `m${i} = motor("${k}", at: (${i * 100}, 0, 0))`).join('\n')}\nlong = motor("NEMA17", length: 48 mm, at: (0, 100, 0), facing: X)\nturned = motor("SG90", at: (100, 100, 0), turn: 90 deg)\n`);
    expect(codes(b)).toEqual([]);
    expect(b.report.bodies.every((x) => x.solids === 1)).toBe(true);
    expect(box(b, 'm0')).toEqual([[-21.15, -21.15, -38], [21.15, 21.15, 24]]);
    expect(box(b, 'm1')).toEqual([[71.8, -28.2, -56], [128.2, 28.2, 21]]);
    expect(box(b, 'm2')).toEqual([[179, -25, -19], [221, 6, 10]]);
    expect(box(b, 'm3')).toEqual([[289.5, -6.2, -15.6], [321.5, 6.2, 11.1]]);
    expect(box(b, 'long')).toEqual([[-48, 78.85, -21.15], [24, 121.15, 21.15]]);
    expect(box(b, 'turned')).toEqual([[93.8, 89.5, -15.6], [106.2, 121.5, 11.1]]);
  });
});
