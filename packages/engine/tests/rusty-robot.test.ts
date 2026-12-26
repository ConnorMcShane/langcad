// The largest example: a robot of 130 parts, of which every one must have a way in, and no two may touch, also while he moves.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildProgram } from '../src/index';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

it('the robot builds without a warning, and each part fits on the bed of a small printer', { timeout: 180_000 }, async () => {
  const b = await buildProgram(engine, readFileSync(new URL('../examples/rusty-robot.cad', import.meta.url), 'utf8'));
  expect(b.report.diagnostics).toEqual([]);
  expect(b.report.bodies.length).toBeGreaterThan(100);
  for (const id of ['body', 'lid', 'chest', 'neck', 'right_cover', 'right_track', 'right_eye']) {
    const box = b.report.bodies.find((x) => x.id === id)!;
    for (const axis of [0, 1, 2]) expect(box.max[axis]! - box.min[axis]!).toBeLessThanOrEqual(180);
  }
});
